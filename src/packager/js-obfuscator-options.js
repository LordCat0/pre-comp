export default {
  target: 'browser',
  optionsPreset: 'high-obfuscation',
  controlFlowFlatteningThreshold: 0.15,
  deadCodeInjectionThreshold: 0.3,
  debugProtection: false,
  debugProtectionInterval: 0,
  renameGlobals: true,
  splitStrings: false,
  stringArrayThreshold: Number.EPSILON,
  stringArrayEncoding: [],
  stringArrayCallsTransform: false,
  stringArrayWrappersCount: 1,
  stringArrayWrappersType: 'variable',
  unicodeEscapeSequence: true,
  disableConsoleOutput: false
};
