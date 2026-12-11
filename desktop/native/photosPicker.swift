// photosPicker: the system Photos picker for the GIMPshop desktop shell, read-only.
//
// Usage: photosPicker --out <empty private folder> --max <1-100>
//
// Shows PHPickerViewController (macOS 13+), which needs no Photos library permission: the person picks, and
// only the picked items reach this process. Each pick is copied as stored (HEIC, JPEG, PNG or TIFF; anything
// else is asked for as JPEG) into the folder the caller made, under a name this helper builds
// (`photo-<n>.<ext>`). It prints exactly one JSON line on stdout and exits 0:
//   {"status":"ok","files":["photo-1.heic", ...]}   {"status":"cancelled"}
//   {"status":"denied"}   {"status":"failed"}   {"status":"unavailable"}
// It never edits, deletes or creates assets or albums, and imports no PhotoKit write API.

import AppKit
import PhotosUI
import UniformTypeIdentifiers

let maxPhotos = 100

func reply(_ object: [String: Any]) -> Never {
  let data = (try? JSONSerialization.data(withJSONObject: object, options: [])) ?? Data("{\"status\":\"failed\"}".utf8)
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data("\n".utf8))
  exit(0)
}

func parseArguments() -> (out: URL, max: Int)? {
  let args = Array(CommandLine.arguments.dropFirst())
  guard args.count == 4, args[0] == "--out", args[2] == "--max", let max = Int(args[3]), max >= 1, max <= maxPhotos else { return nil }
  let path = args[1]
  guard path.hasPrefix("/"), !path.contains("\0") else { return nil }
  var isDirectory: ObjCBool = false
  guard FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue,
        let contents = try? FileManager.default.contentsOfDirectory(atPath: path), contents.isEmpty else { return nil }
  return (URL(fileURLWithPath: path, isDirectory: true), max)
}

/// Types kept as stored, in preference order, with the extension written. Anything else is asked for as JPEG.
let storedTypes: [(UTType, String)] = [(.heic, "heic"), (.jpeg, "jpg"), (.png, "png"), (.tiff, "tiff")]

func representation(for provider: NSItemProvider) -> (String, String) {
  for (type, ext) in storedTypes where provider.hasItemConformingToTypeIdentifier(type.identifier) {
    // `hasItemConforming` also matches a subtype; take the registered identifier that conforms.
    if let registered = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: type) == true }) {
      return (registered, ext)
    }
  }
  return (UTType.jpeg.identifier, "jpg")
}

final class PickerController: NSObject, PHPickerViewControllerDelegate, NSWindowDelegate {
  let out: URL
  var window: NSWindow?
  var finished = false

  init(out: URL) { self.out = out }

  func windowWillClose(_ notification: Notification) {
    if !finished { reply(["status": "cancelled"]) }
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    finished = true
    window?.orderOut(nil)
    if results.isEmpty { reply(["status": "cancelled"]) }
    let group = DispatchGroup()
    let lock = NSLock()
    var written = [Int: String]()
    for (index, result) in results.enumerated() {
      let (identifier, ext) = representation(for: result.itemProvider)
      let name = "photo-\(index + 1).\(ext)"
      group.enter()
      // The URL is a temporary copy the system removes when this callback returns: copy it first.
      _ = result.itemProvider.loadFileRepresentation(forTypeIdentifier: identifier) { url, _ in
        defer { group.leave() }
        guard let url = url else { return }
        let target = self.out.appendingPathComponent(name, isDirectory: false)
        do {
          try FileManager.default.copyItem(at: url, to: target)
          lock.lock(); written[index] = name; lock.unlock()
        } catch { /* Skipped: the caller sees fewer files. */ }
      }
    }
    group.notify(queue: .main) {
      let files = written.keys.sorted().compactMap { written[$0] }
      reply(files.isEmpty ? ["status": "failed"] : ["status": "ok", "files": files])
    }
  }
}

guard let arguments = parseArguments() else { reply(["status": "failed"]) }
guard #available(macOS 13.0, *) else { reply(["status": "unavailable"]) }

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = PickerController(out: arguments.out)

var configuration = PHPickerConfiguration()
configuration.selectionLimit = arguments.max
configuration.filter = .images
// Originals as stored (HEIC stays HEIC), not a compatible transcode.
configuration.preferredAssetRepresentationMode = .current
let picker = PHPickerViewController(configuration: configuration)
picker.delegate = controller

let window = NSWindow(contentViewController: picker)
window.title = "Import from Photos"
window.delegate = controller
window.isReleasedWhenClosed = false
controller.window = window
window.center()
window.makeKeyAndOrderFront(nil)
app.activate(ignoringOtherApps: true)
app.run()
