import AVFoundation

private enum CaptureError: Error { case unavailable, invalidFormat }

final class CallCapture {
  private var active: String?
  private var engine: AVAudioEngine?
  private var observers: [NSObjectProtocol] = []

  func start(_ id: String, emit: @escaping (String, [String: Any?]) -> Void) throws -> [String: String] {
    let session = AVAudioSession.sharedInstance()
    guard !id.isEmpty, active == nil, session.recordPermission == .granted,
          session.isInputAvailable else { throw CaptureError.unavailable }
    active = id
    do {
      var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
      #if compiler(>=6.2)
      options.insert(.allowBluetoothHFP)
      #else
      options.insert(.allowBluetooth)
      #endif
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
      try session.setActive(true)
      let graph = AVAudioEngine()
      let mic = graph.inputNode
      // Voice processing is optional. Report the effective state, not the request.
      try? mic.setVoiceProcessingEnabled(true)
      let format = mic.outputFormat(forBus: 0)
      guard format.sampleRate >= 8000, format.channelCount > 0,
            format.commonFormat == .pcmFormatFloat32,
            !format.isInterleaved || format.channelCount == 1 else { throw CaptureError.invalidFormat }
      let rate = format.sampleRate
      mic.installTap(onBus: 0, bufferSize: AVAudioFrameCount(rate * 0.04), format: format) {
        [weak self] buffer, _ in
        guard buffer.frameLength > 0, let samples = buffer.floatChannelData?[0] else { return }
        // Copy one channel before the engine recycles its buffer. Encoding and
        // event delivery happen off the audio thread, never to disk.
        let bytes = Data(bytes: samples, count: Int(buffer.frameLength) * MemoryLayout<Float>.size)
        DispatchQueue.main.async { [weak self] in
          guard let self, self.active == id, let engine = self.engine else { return }
          // A player or a route change can reconfigure the shared session.
          // Sample this off the render thread and fail closed on bypass.
          let input = engine.inputNode
          let processed = engine.isRunning && session.category == .playAndRecord &&
            session.mode == .voiceChat && input.isVoiceProcessingEnabled &&
            !input.isVoiceProcessingBypassed
          emit("onCallSamples", ["id": id, "pcm": bytes.base64EncodedString(),
                                 "rate": rate, "echoCancellation": processed])
        }
      }
      engine = graph
      try graph.start()

      let center = NotificationCenter.default
      let end: () -> Void = { [weak self] in
        guard let self, self.active == id else { return }
        self.stop(id)
        emit("onCallEnded", ["id": id])
      }
      observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
        object: session, queue: .main) { note in
          if let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
             type == AVAudioSession.InterruptionType.began.rawValue { end() }
        })
      observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
        object: session, queue: .main) { note in
          guard let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
          if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
             reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue { end() }
        })
      return ["input": session.currentRoute.inputs.first?.portName ?? "",
              "output": session.currentRoute.outputs.first?.portName ?? ""]
    } catch {
      stop(id)
      throw error
    }
  }

  func stop(_ id: String) {
    guard active == id else { return }
    active = nil
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  func close() {
    if Thread.isMainThread {
      if let id = active { stop(id) }
    } else {
      DispatchQueue.main.async { [self] in if let id = active { stop(id) } }
    }
  }
}
