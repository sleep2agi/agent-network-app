import ExpoModulesCore

// Expo 56 AudioStream.start sets .record even if setAudioModeAsync requested
// .playAndRecord. Keep dictation on that stream and own active voice calls
// across foreground, background, and lock-screen transitions (#6658).
public final class AnetCallAudioModule: Module {
  private let capture = CallCapture()

  private func wireCaptureCallbacks() {
    self.capture.onInterrupted = { [weak self] id, paused in
      self?.sendEvent("onCallInterrupted", ["id": id, "paused": paused])
    }
  }

  public func definition() -> ModuleDefinition {
    Name("AnetCallAudio")
    Events("onCallSamples", "onCallPlayed", "onCallEnded", "onCallInterrupted")

    AsyncFunction("start") { (id: String) -> [String: String] in
      self.wireCaptureCallbacks()
      return try self.capture.start(id) { [weak self] event, body in
        self?.sendEvent(event, body)
      }
    }.runOnQueue(.main)

    AsyncFunction("startRealtime") { (id: String) -> [String: String] in
      self.wireCaptureCallbacks()
      return try self.capture.start(id, realtime: true) { [weak self] event, body in
        self?.sendEvent(event, body)
      }
    }.runOnQueue(.main)

    AsyncFunction("playPcm") { (id: String, seq: Int, pcm: String) in
      try self.capture.play(id, pcm: pcm) { [weak self] in
        self?.sendEvent("onCallPlayed", ["id": id, "seq": seq])
      }
    }.runOnQueue(.main)

    AsyncFunction("clearPcm") { (id: String) in
      self.capture.clear(id)
    }.runOnQueue(.main)

    AsyncFunction("stop") { (id: String) in
      self.capture.stop(id)
    }.runOnQueue(.main)

    OnDestroy {
      self.capture.onInterrupted = nil
      self.capture.close()
    }
  }
}
