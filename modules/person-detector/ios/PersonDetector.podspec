Pod::Spec.new do |s|
  s.name           = 'PersonDetector'
  s.version        = '0.1.0'
  s.summary        = 'Finds people in a photo'
  s.description    = 'Finds people in a photo with Apple Vision, on the device'
  s.author         = ''
  s.homepage       = 'https://github.com/shreyanshpatwa20/hostel-tag-ar'
  s.license        = { type: 'UNLICENSED' }
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'Vision'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
