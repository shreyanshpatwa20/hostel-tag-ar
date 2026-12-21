Pod::Spec.new do |s|
  s.name           = 'BleBeacon'
  s.version        = '0.1.0'
  s.summary        = 'Broadcasts this player as a Bluetooth LE service UUID'
  s.description    = 'Broadcasts this player as a Bluetooth LE service UUID so nearby phones can detect it'
  s.author         = ''
  s.homepage       = 'https://github.com/shreyanshpatwa20/hostel-tag-ar'
  s.license        = { type: 'UNLICENSED' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CoreBluetooth'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
