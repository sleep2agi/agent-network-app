Pod::Spec.new do |s|
  s.name = 'AnetHtmlPreview'
  s.version = '0.1.0'
  s.summary = 'Sandboxed system WKWebView HTML preview for ANet'
  s.author = 'ANet'
  s.homepage = 'https://anet.sh'
  s.license = 'MIT'
  s.platform = :ios, '16.4'
  s.source = { git: 'https://github.com/sleep2agi/agent-network-app.git' }
  s.static_framework = true
  s.swift_version = '5.9'
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WebKit'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
