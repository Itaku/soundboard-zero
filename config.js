// Soundboard Zero base config — optional static per-deck Companion triggers.
// Format: page/row/column  e.g. "1/2/5". Leave the objects empty if unused.
// NOTE: this file is served publicly. Keep it free of add-on-specific settings.
var SOUNDBOARD_CONFIG = {
  // Fire a Companion button when a deck is opened: { 'deck-value': '1/2/3' }
  deckCompanions: {},

  // Show a play button on the deck bar that fires Companion:
  // { 'deck-value': { label: 'Go', companion: '1/2/3' } }
  deckSideButtons: {},

  // WebRTC Output relay origin. Leave empty to use the site this page was
  // loaded from (works on the hosted deployment). Set it when running from a
  // local file, e.g. 'https://your-deployment.example'.
  streamRelay: '',
};
