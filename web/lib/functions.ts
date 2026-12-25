/** What a module does, in alphabetical order. The keys are ModuleFunction in models.py. */
export const moduleFunctions = {
  attenuator: "Attenuator",
  clock: "Clock and triggers",
  controller: "Controller",
  delay: "Delay",
  distortion: "Distortion and wavefolder",
  drum: "Drum",
  effect: "Effect",
  envelope: "Envelope",
  filter: "Filter",
  io: "Input and output",
  lfo: "LFO and modulation",
  logic: "Logic",
  midi: "MIDI",
  mixer: "Mixer",
  multi: "Multi-function",
  multiple: "Multiple",
  oscillator: "Oscillator",
  quantizer: "Quantizer",
  random: "Random",
  resonator: "Resonator",
  reverb: "Reverb",
  sampler: "Sampler",
  scope: "Scope and tuner",
  sequencer: "Sequencer",
  switch: "Switch",
  utility: "Utility",
  vca: "VCA",
  voice: "Synth voice",
} as const;

export type ModuleFunction = keyof typeof moduleFunctions;

export const functionNames = (functions: ModuleFunction[]) =>
  functions.map((name) => moduleFunctions[name] ?? name);

/** The two fields of a form, the main function first. Choosing one twice counts once. */
export const functionsIn = (form: FormData) => [
  ...new Set(form.getAll("function").map(String).filter(Boolean)),
];
