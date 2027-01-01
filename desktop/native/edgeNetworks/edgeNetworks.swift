// edgeNetworks: the two networks behind the fine edge of a cut-out, run by Core ML on the graphics chip.
//
//   edgeNetworks compile <package.mlpackage> <compiled.mlmodelc>   makes a network ready for this Mac, once
//   edgeNetworks <folder>                                          answers with outline.mlmodelc and strands.mlmodelc of that folder
//
// It answers on standard output what comes on standard input. A message is one line of JSON, and after it as many raw bytes as its `bytes` says:
//   {"is":"outline","bytes":[n]}  a whole picture, 3 x 1024 x 1024 floats of 32 bits, normalized   ->  {"is":"made","bytes":[m]}  1024 x 1024 floats, 0 to 1
//   {"is":"strands","bytes":[n]}  a tile and its map, 4 x 1024 x 1024 floats                       ->  the same
//   {"is":"rest"}                 gives the memory back                                            ->  {"is":"made","bytes":[]}
// What cannot be done comes back as {"is":"failed","why":"..."}. It ends with its input. It opens no connection and reads nothing but that folder.

import CoreML
import Foundation

let side = 1024

struct Failure: Error { let why: String }

final class Network {
  let model: MLModel
  init(_ compiled: URL) throws {
    let settings = MLModelConfiguration()
    settings.computeUnits = .cpuAndGPU
    model = try MLModel(contentsOf: compiled, configuration: settings)
  }

  func run(_ bytes: Data, channels: Int) throws -> Data {
    guard bytes.count == channels * side * side * 4 else { throw Failure(why: "The picture has \(bytes.count) bytes.") }
    let input = try MLMultiArray(shape: [1, NSNumber(value: channels), NSNumber(value: side), NSNumber(value: side)], dataType: .float32)
    input.withUnsafeMutableBytes { to, _ in _ = bytes.copyBytes(to: to) }
    let made = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: ["x": input]))
    guard let name = made.featureNames.first, let picture = made.featureValue(for: name)?.multiArrayValue, picture.count == side * side, picture.dataType == .float32 else { throw Failure(why: "The network gave no picture.") }
    var out = Data(count: side * side * 4)
    let step = picture.strides[picture.strides.count - 2].intValue * 4
    out.withUnsafeMutableBytes { to in
      picture.withUnsafeBytes { from in
        for row in 0..<side { memcpy(to.baseAddress! + row * side * 4, from.baseAddress! + row * step, side * 4) }
      }
    }
    return out
  }
}

let input = FileHandle.standardInput, output = FileHandle.standardOutput

func read(_ count: Int) -> Data? {
  var all = Data(capacity: count)
  while all.count < count {
    guard let some = try? input.read(upToCount: count - all.count), !some.isEmpty else { return nil }
    all.append(some)
  }
  return all
}
func readLine() -> Data? {
  var line = Data()
  while let one = read(1) { if one[one.startIndex] == 10 { return line }; line.append(one); if line.count > 10_000 { return nil } }
  return nil
}
func say(_ message: [String: Any], _ bytes: Data = Data()) {
  var line = (try? JSONSerialization.data(withJSONObject: message)) ?? Data("{\"is\":\"failed\",\"why\":\"no words\"}".utf8)
  line.append(10)
  output.write(line)
  if !bytes.isEmpty { output.write(bytes) }
}

let words = CommandLine.arguments
if words.count == 4, words[1] == "compile" {
  do {
    let made = try MLModel.compileModel(at: URL(fileURLWithPath: words[2]))
    try FileManager.default.moveItem(at: made, to: URL(fileURLWithPath: words[3]))
    exit(0)
  } catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(1)
  }
}
guard words.count == 2 else { exit(2) }
let folder = URL(fileURLWithPath: words[1], isDirectory: true)
let channels = ["outline": 3, "strands": 4]
var loaded: [String: Network] = [:]

while let line = readLine() {
  guard let message = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any], let name = message["is"] as? String else { exit(3) }
  let size = ((message["bytes"] as? [Int]) ?? []).first ?? 0
  guard size >= 0, size <= 4 * side * side * 4, let bytes = size == 0 ? Data() : read(size) else { exit(3) }
  autoreleasepool {
    do {
      if name == "rest" { loaded = [:]; say(["is": "made", "bytes": [Int]()]); return }
      guard let deep = channels[name] else { throw Failure(why: "There is no network called \(name).") }
      let network = try loaded[name] ?? Network(folder.appendingPathComponent("\(name).mlmodelc", isDirectory: true))
      loaded[name] = network
      let made = try network.run(bytes, channels: deep)
      say(["is": "made", "bytes": [made.count]], made)
    } catch { say(["is": "failed", "why": (error as? Failure)?.why ?? error.localizedDescription]) }
  }
}
