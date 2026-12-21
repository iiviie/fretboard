// ffmpeg ... -pix_fmt bgra -f rawvideo - | hands <w> <h> <fps> : one JSON line per frame, every hand Apple's Vision finds.
// {"t":1.2,"hands":[{"side":"left","conf":0.9,"pts":{"indexTip":[x,y,c],...}}]}  pixels, y down
import Foundation
import Vision
import CoreVideo
let a = CommandLine.arguments
let w = Int(a[1])!, h = Int(a[2])!, fps = Double(a[3])!
let names: [(VNHumanHandPoseObservation.JointName, String)] = [(.wrist,"wrist"),(.thumbTip,"thumbTip"),(.indexMCP,"indexMCP"),(.indexPIP,"indexPIP"),(.indexDIP,"indexDIP"),(.indexTip,"indexTip"),(.middleMCP,"middleMCP"),(.middlePIP,"middlePIP"),(.middleTip,"middleTip"),(.ringMCP,"ringMCP"),(.ringPIP,"ringPIP"),(.ringTip,"ringTip"),(.littleMCP,"littleMCP"),(.littlePIP,"littlePIP"),(.littleTip,"littleTip")]
var pb: CVPixelBuffer?
CVPixelBufferCreate(nil, w, h, kCVPixelFormatType_32BGRA, [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &pb)
let row = w * 4; var i = 0
var line = [UInt8](repeating: 0, count: row * h)
while fread(&line, 1, row * h, stdin) == row * h {
  autoreleasepool {
    CVPixelBufferLockBaseAddress(pb!, [])
    let base = CVPixelBufferGetBaseAddress(pb!)!, stride = CVPixelBufferGetBytesPerRow(pb!)
    line.withUnsafeBytes { s in for y in 0..<h { memcpy(base + y * stride, s.baseAddress! + y * row, row) } }
    CVPixelBufferUnlockBaseAddress(pb!, [])
    let r = VNDetectHumanHandPoseRequest(); r.maximumHandCount = 4
    try? VNImageRequestHandler(cvPixelBuffer: pb!, options: [:]).perform([r])
    var hs: [[String: Any]] = []
    for o in r.results ?? [] {
      var p: [String: [Double]] = [:]
      for (n, k) in names { if let q = try? o.recognizedPoint(n), q.confidence > 0.1 { p[k] = [Double(q.location.x) * Double(w), (1 - Double(q.location.y)) * Double(h), Double(q.confidence)] } }
      hs.append(["side": o.chirality == .left ? "left" : o.chirality == .right ? "right" : "?", "conf": Double(o.confidence), "pts": p])
    }
    let d = try! JSONSerialization.data(withJSONObject: ["t": Double(i) / fps, "hands": hs], options: [.sortedKeys])
    print(String(data: d, encoding: .utf8)!)
  }
  i += 1
}
