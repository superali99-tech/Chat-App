// Runtime configuration (overwritten by the Docker image / deployment).
// apiUrl: base URL of the Verda API. Empty = same origin with "/api" prefix in production,
// http://localhost:4000 during development.
window.__VERDA_CONFIG__ = window.__VERDA_CONFIG__ || { apiUrl: '' };
