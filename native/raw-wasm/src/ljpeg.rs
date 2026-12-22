//! Lossless JPEG (ITU-T T.81 Annex H, SOF3), the compression inside a DNG with `Compression` 7: 1 to 4 interleaved
//! components, 2 to 16 bits, predictors 1 to 7, restart intervals. Written for this crate because rawloader reads only
//! predictor 1 with 2 or 3 components. Every malformed stream is `None`, never a panic.

struct Huffman {
    /// `LOOKUP_BITS`-bit prefix -> (code length, difference category); length 0 falls back to the canonical search.
    lookup: Vec<(u8, u8)>,
    /// Per code length: the first code, its index in `values`, and the number of codes.
    first: [(u32, usize, u32); 17],
    values: Vec<u8>,
}

const LOOKUP_BITS: u32 = 12;

impl Huffman {
    fn new(counts: &[u8], values: &[u8]) -> Option<Huffman> {
        let mut first = [(0u32, 0usize, 0u32); 17];
        let mut lookup = vec![(0u8, 0u8); 1 << LOOKUP_BITS];
        let (mut code, mut index) = (0u32, 0usize);
        for length in 1..=16usize {
            let n = counts[length - 1] as u32;
            if code + n > 1 << length {
                return None;
            }
            first[length] = (code, index, n);
            for _ in 0..n {
                let value = *values.get(index)?;
                if value > 16 {
                    return None;
                }
                if length as u32 <= LOOKUP_BITS {
                    let shift = LOOKUP_BITS - length as u32;
                    let at = (code << shift) as usize;
                    lookup[at..at + (1 << shift)].fill((length as u8, value));
                }
                code += 1;
                index += 1;
            }
            code <<= 1;
        }
        Some(Huffman { lookup, first, values: values.to_vec() })
    }
}

/// Reads the entropy-coded bits, dropping the stuffed zero after 0xFF and stopping at a marker.
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
    hold: u64,
    count: u32,
    /// Zero bits supplied after the data ran out: a few are normal lookahead, more mean a truncated stream.
    invented: u32,
}

impl Bits<'_> {
    #[inline]
    fn fill(&mut self) {
        while self.count <= 48 {
            let mut byte = 0u8;
            match self.data.get(self.at) {
                Some(0xff) if self.data.get(self.at + 1) != Some(&0) => self.invented += 8,
                Some(0xff) => {
                    byte = 0xff;
                    self.at += 2;
                }
                Some(&value) => {
                    byte = value;
                    self.at += 1;
                }
                None => self.invented += 8,
            }
            self.hold = (self.hold << 8) | byte as u64;
            self.count += 8;
        }
    }

    #[inline]
    fn difference(&mut self, table: &Huffman) -> Option<i32> {
        if self.count < 32 {
            self.fill();
        }
        let peek = (self.hold >> (self.count - LOOKUP_BITS)) as usize & ((1 << LOOKUP_BITS) - 1);
        let (mut length, mut category) = table.lookup[peek];
        if length == 0 {
            for candidate in LOOKUP_BITS + 1..=16 {
                let code = (self.hold >> (self.count - candidate)) as u32 & ((1 << candidate) - 1);
                let (first, index, n) = table.first[candidate as usize];
                if code >= first && code - first < n {
                    length = candidate as u8;
                    category = table.values[index + (code - first) as usize];
                    break;
                }
            }
            if length == 0 {
                return None;
            }
        }
        self.count -= length as u32;
        match category {
            0 => Some(0),
            16 => Some(32768),
            bits => {
                let bits = bits as u32;
                self.count -= bits;
                let value = (self.hold >> self.count) as i32 & ((1 << bits) - 1);
                Some(if value < 1 << (bits - 1) { value - (1 << bits) + 1 } else { value })
            }
        }
    }

    fn overrun(&self) -> bool {
        self.invented > self.count
    }

    /// Continues after the next restart marker.
    fn restart(&mut self) -> Option<()> {
        while !(self.data.get(self.at) == Some(&0xff) && matches!(self.data.get(self.at + 1), Some(0xd0..=0xd7))) {
            self.at += 1;
            if self.at >= self.data.len() {
                return None;
            }
        }
        self.at += 2;
        self.hold = 0;
        self.count = 0;
        self.invented = 0;
        Some(())
    }
}

fn be16(data: &[u8], at: usize) -> Option<usize> {
    Some((*data.get(at)? as usize) << 8 | *data.get(at + 1)? as usize)
}

/// The samples in stream order (components interleaved, row by row). `None` unless the stream holds exactly `expected`
/// samples: a DNG tile may be coded with another width and height than its own, but never with another sample count.
pub(crate) fn decode(data: &[u8], expected: usize) -> Option<Vec<u16>> {
    if data.get(..2)? != [0xff, 0xd8] {
        return None;
    }
    let mut tables: [Option<Huffman>; 4] = [None, None, None, None];
    let (mut width, mut height, mut precision) = (0usize, 0usize, 0usize);
    let mut components: Vec<u8> = Vec::new();
    let mut restart_interval = 0usize;
    let mut at = 2usize;
    loop {
        while *data.get(at)? == 0xff && *data.get(at + 1)? == 0xff {
            at += 1;
        }
        if data[at] != 0xff {
            return None;
        }
        let marker = data[at + 1];
        let length = be16(data, at + 2)?;
        let body = data.get(at + 4..at + 2 + length.max(2))?;
        at += 2 + length.max(2);
        match marker {
            0xc3 => {
                precision = *body.first()? as usize;
                height = be16(body, 1)?;
                width = be16(body, 3)?;
                let n = *body.get(5)? as usize;
                if !(2..=16).contains(&precision) || !(1..=4).contains(&n) {
                    return None;
                }
                for c in 0..n {
                    // Subsampled components never occur in a DNG.
                    if *body.get(7 + c * 3)? != 0x11 {
                        return None;
                    }
                    components.push(body[6 + c * 3]);
                }
            }
            0xc4 => {
                let mut rest = body;
                while !rest.is_empty() {
                    let id = rest[0] as usize;
                    let counts = rest.get(1..17)?;
                    let n: usize = counts.iter().map(|&c| c as usize).sum();
                    if id > 3 {
                        return None;
                    }
                    tables[id] = Some(Huffman::new(counts, rest.get(17..17 + n)?)?);
                    rest = &rest[17 + n..];
                }
            }
            0xdd => restart_interval = be16(body, 0)?,
            0xda => {
                let n = components.len();
                if n == 0 || *body.first()? as usize != n || width * height * n != expected || expected == 0 {
                    return None;
                }
                let mut order: Vec<&Huffman> = Vec::with_capacity(n);
                for c in 0..n {
                    if *body.get(1 + c * 2)? != components[c] {
                        return None;
                    }
                    order.push(tables.get((*body.get(2 + c * 2)? >> 4) as usize)?.as_ref()?);
                }
                let predictor = *body.get(1 + n * 2)?;
                let shift = (*body.get(3 + n * 2)? & 15) as usize;
                if !(1..=7).contains(&predictor) || shift >= precision || (restart_interval % width) != 0 {
                    return None;
                }
                let start = 1i32 << (precision - shift - 1);
                let scan = Scan { width, height, predictor, start, restart_rows: restart_interval / width };
                let bits = Bits { data: &data[at..], at: 0, hold: 0, count: 0, invented: 0 };
                let mut out = match n {
                    1 => scan.read::<1>(bits, [order[0]]),
                    2 => scan.read::<2>(bits, [order[0], order[1]]),
                    3 => scan.read::<3>(bits, [order[0], order[1], order[2]]),
                    _ => scan.read::<4>(bits, [order[0], order[1], order[2], order[3]]),
                }?;
                if shift > 0 {
                    out.iter_mut().for_each(|v| *v <<= shift);
                }
                return Some(out);
            }
            // Another frame type is not lossless JPEG; end of image without a scan is empty.
            0xc0..=0xcf | 0xd9 => return None,
            _ => {}
        }
    }
}

struct Scan {
    width: usize,
    height: usize,
    predictor: u8,
    start: i32,
    restart_rows: usize,
}

impl Scan {
    fn read<const N: usize>(&self, mut bits: Bits, tables: [&Huffman; N]) -> Option<Vec<u16>> {
        let row = self.width * N;
        let mut out = vec![0u16; row * self.height];
        for y in 0..self.height {
            let restarted = self.restart_rows > 0 && y > 0 && y % self.restart_rows == 0;
            if restarted {
                bits.restart()?;
            }
            let first_row = y == 0 || restarted;
            let (above, rest) = out.split_at_mut(y * row);
            let line = &mut rest[..row];
            let up: &[u16] = if first_row { &[] } else { &above[(y - 1) * row..] };
            // The first sample of a line has no left neighbour: it is predicted from the line above, or the mid value.
            let mut left = [0i32; N];
            for c in 0..N {
                let predicted = if first_row { self.start } else { up[c] as i32 };
                left[c] = (predicted + bits.difference(tables[c])?) & 0xffff;
                line[c] = left[c] as u16;
            }
            if first_row || self.predictor == 1 {
                for pixel in line[N..].chunks_exact_mut(N) {
                    for c in 0..N {
                        left[c] = (left[c] + bits.difference(tables[c])?) & 0xffff;
                        pixel[c] = left[c] as u16;
                    }
                }
            } else {
                for x in 1..self.width {
                    for c in 0..N {
                        let i = x * N + c;
                        let (a, b, d) = (left[c], up[i] as i32, up[i - N] as i32);
                        let predicted = match self.predictor {
                            2 => b,
                            3 => d,
                            4 => a + b - d,
                            5 => a + ((b - d) >> 1),
                            6 => b + ((a - d) >> 1),
                            _ => (a + b) >> 1,
                        };
                        left[c] = (predicted + bits.difference(tables[c])?) & 0xffff;
                        line[i] = left[c] as u16;
                    }
                }
            }
            if bits.overrun() {
                return None;
            }
        }
        Some(out)
    }
}
