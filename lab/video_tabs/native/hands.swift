// hands <fd of shared memory> <its bytes> : a helper that watch.py keeps alive. Every line "n w h" on stdin says that n BGR pictures of
// w x h lie in the shared memory, one after the other; the answer on stdout, for every picture: how many hands Apple's Vision finds
// there, then 47 numbers for each hand: side (-1 left, 1 right, 0 unknown), confidence, and x, y, confidence of 15 joints in pixels, y
// down, in the order of `joints` (nan: not seen). All as Float64. It ends when stdin does.
import Foundation
import Vision
import CoreVideo
import Accelerate
let size = Int(CommandLine.arguments[2])!, memory = mmap(nil, size, PROT_READ, MAP_SHARED, Int32(CommandLine.arguments[1])!, 0)!
if memory == MAP_FAILED { exit(2) }
let joints: [VNHumanHandPoseObservation.JointName] = [.indexDIP, .indexMCP, .indexPIP, .indexTip, .littleMCP, .littlePIP, .littleTip, .middleMCP, .middlePIP, .middleTip, .ringMCP, .ringPIP, .ringTip, .thumbTip, .wrist]
var pb: CVPixelBuffer?
while let line = readLine() {
  let q = line.split(separator: " ").map { Int($0)! }, n = q[0], w = q[1], h = q[2]; var out: [Double] = []
  if pb == nil || CVPixelBufferGetWidth(pb!) != w || CVPixelBufferGetHeight(pb!) != h {
    pb = nil; CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
  }
  for i in 0..<n {
    autoreleasepool {
      CVPixelBufferLockBaseAddress(pb!, [])
      var from = vImage_Buffer(data: memory + i * w * h * 3, height: vImagePixelCount(h), width: vImagePixelCount(w), rowBytes: w * 3)
      var to = vImage_Buffer(data: CVPixelBufferGetBaseAddress(pb!)!, height: vImagePixelCount(h), width: vImagePixelCount(w), rowBytes: CVPixelBufferGetBytesPerRow(pb!))
      vImageConvert_RGB888toRGBA8888(&from, nil, 255, &to, false, vImage_Flags(kvImageDoNotTile))      // the order of the three stays as it is: BGR to BGRA
      CVPixelBufferUnlockBaseAddress(pb!, [])
      let r = VNDetectHumanHandPoseRequest(); r.maximumHandCount = 4
      try? VNImageRequestHandler(cvPixelBuffer: pb!, options: [:]).perform([r])
      let found = r.results ?? []; out.append(Double(found.count))
      for o in found {
        out += [o.chirality == .left ? -1 : o.chirality == .right ? 1 : 0, Double(o.confidence)]
        for j in joints {
          if let p = try? o.recognizedPoint(j), p.confidence > 0.1 { out += [Double(p.location.x) * Double(w), (1 - Double(p.location.y)) * Double(h), Double(p.confidence)] } else { out += [.nan, .nan, .nan] }
        }
      }
    }
  }
  out.withUnsafeBytes { b in var at = 0; while at < b.count { let k = write(1, b.baseAddress! + at, b.count - at); if k <= 0 { exit(1) }; at += k } }
}
