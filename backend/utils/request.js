// A small fetch-based stand-in for the deprecated request-promise-native package.
// Like it, get() and post() resolve with the response body (a string, or parsed JSON
// when `json: true`) and reject with a StatusCodeError on a non-2xx response, so the
// existing callers can keep checking e.statusCode and e.response.headers.

class StatusCodeError extends Error {
  constructor(statusCode, body, options, response) {
    super(`${statusCode} - ${typeof body === "string" ? body : JSON.stringify(body)}`);
    this.name = "StatusCodeError";
    this.statusCode = statusCode;
    this.error = body;
    // Only the method and URL: the headers carry the user's Spotify token
    this.options = options;
    this.response = response;
  }
}

async function send(method, url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body;

  if (options.form) {
    body = new URLSearchParams(options.form);
  } else if (options.body !== undefined) {
    body = options.json ? JSON.stringify(options.body) : options.body;
    if (options.json) headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, { method, headers, body });
  const text = await res.text();

  let result = text;
  if (options.json && text) {
    try {
      result = JSON.parse(text);
    } catch (e) {
      // Not JSON: keep the raw text
    }
  }

  if (!res.ok) {
    throw new StatusCodeError(res.status, result, { method, url }, {
      statusCode: res.status,
      headers: Object.fromEntries(res.headers),
      body: result
    });
  }

  return result;
}

module.exports = {
  StatusCodeError,
  get: (url, options) => send("GET", url, options),
  post: (url, options) => send("POST", url, options)
};
