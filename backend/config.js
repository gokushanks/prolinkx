/**
 * Backend configuration constants.
 * Centralize defaults so changing model for all clients is a single change.
 */
module.exports = {
  DEFAULT_MODEL: process.env.DEFAULT_MODEL || 'gpt-5-mini',
};
