// Reads a photo of a shortage list with Apple's on-device text recognition (Vision framework, macOS 13+).
// Free, offline, Arabic + English. Prints JSON: {"lines":[{"text","conf","top","h","crossed"}]}
// top/h are percent of the image height, left/w percent of its width. "crossed" = a long horizontal stroke runs through the line.
// Build: swiftc -O read_list.swift -o read_list     Run: ./read_list photo.jpg
import Foundation
import Vision
import AppKit

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }
guard CommandLine.arguments.count > 1, let img = NSImage(contentsOfFile: CommandLine.arguments[1]) else { fail("usage: read_list <image>") }
var rect = CGRect(origin: .zero, size: img.size)
guard let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil) else { fail("not an image") }
let W = cg.width, H = cg.height

// Grayscale copy for the strike-through check (row 0 = top of the image).
let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W,
                    space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
ctx.draw(cg, in: CGRect(x: 0, y: 0, width: W, height: H))
let px = ctx.data!.bindMemory(to: UInt8.self, capacity: W * H)

let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.recognitionLanguages = ["ar-SA", "en-US"]
req.usesLanguageCorrection = true      // tested: 10/11 lines right with it, 8/11 without
do { try VNImageRequestHandler(cgImage: cg).perform([req]) } catch { fail("recognition failed: \(error)") }

// Longest near-continuous dark horizontal run inside the line's box, as a share of the box width.
// Handwriting joins letters, but words and the "—" before the quantity break it up (tested: normal lines <= 0.47, crossed-out 0.85).
func strikeShare(_ b: CGRect) -> Double {
  let x0 = max(0, Int(b.minX * Double(W))), x1 = min(W, Int(b.maxX * Double(W)))
  let y0 = max(0, Int((1 - b.maxY) * Double(H))), y1 = min(H, Int((1 - b.minY) * Double(H)))
  guard x1 > x0, y1 > y0 else { return 0 }
  // Tolerances scale with the photo so a wavy pen stroke still counts as one line at any resolution.
  let band = max(2, H / 500), maxGap = max(3, W / 300)
  var best = 0
  for y in y0..<y1 {
    var run = 0, gap = 0
    for x in x0..<x1 {
      var dark = false
      for dy in -band...band { let yy = y + dy; if yy >= 0 && yy < H && px[yy * W + x] < 110 { dark = true; break } }
      if dark { run += 1 + gap; gap = 0 } else { gap += 1; if gap > maxGap { run = 0; gap = 0 } }
      best = max(best, run)
    }
  }
  return Double(best) / Double(x1 - x0)
}

var out: [[String: Any]] = []
for o in (req.results ?? []).sorted(by: { $0.boundingBox.maxY > $1.boundingBox.maxY }) {
  guard let c = o.topCandidates(1).first else { continue }
  let b = o.boundingBox
  out.append(["text": c.string, "conf": Double(c.confidence),
              "top": (1 - b.maxY) * 100, "h": b.height * 100, "left": b.minX * 100, "w": b.width * 100, "crossed": strikeShare(b) > 0.7])
}
let data = try! JSONSerialization.data(withJSONObject: ["engine": "apple-vision", "lines": out])
print(String(data: data, encoding: .utf8)!)
