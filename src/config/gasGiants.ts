/** Named gas palettes, used when a body is created. A saved gas body stores its resolved colours, not the name. */
export const GAS_PALETTES = {
  lagoon: { label: 'Lagoon · teal / copper', colors: ['#103949', '#287e88', '#8dc5b9', '#f1dfb4', '#b96d46'] },
  amethyst: { label: 'Amethyst · violet / peach', colors: ['#302042', '#735295', '#bd91b7', '#f5dac5', '#e78c78'] },
  cobalt: { label: 'Cobalt · blue / pearl', colors: ['#182748', '#335ba1', '#62a0c9', '#d5eced', '#bc9472'] },
  ember: { label: 'Ember · burgundy / gold', colors: ['#381f35', '#95534b', '#df965a', '#f8dfb5', '#8e77a6'] },
  jade: { label: 'Jade · emerald / ivory', colors: ['#183a34', '#367662', '#a2bc80', '#eee4bf', '#628eb0'] },
  pearl: { label: 'Pearl · slate / rose', colors: ['#30384d', '#6c829c', '#bec1d1', '#f1e4dd', '#cd9a99'] },
} as const
/** A supported named gas palette. */
export type GasPalette = keyof typeof GAS_PALETTES
