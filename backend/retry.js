const requestPromise = require("./utils/request");
const {timeout} = require('./utils/index');

module.exports = {
  // GETs a URL, retrying when the API is rate limited (429), has a server error (5xx) or
  // can't be reached, up to num tries in all. Other errors, like 403 Forbidden, are
  // thrown straight away, since retrying won't change them. Pass no access_token for
  // APIs that don't need one.
  async retry (num, access_token, url) {
    const options = access_token ? {headers: {'Authorization': `Bearer ${access_token}`}} : {};
    for (let attempt = 1; ; attempt++) {
      try {
        return await requestPromise.get(url, options);
      } catch(e) {
        const {origin, pathname} = new URL(url);
        console.log(`GET ${origin}${pathname} failed: ${e.statusCode ?? e.message}`);
        const retriable = e.statusCode === undefined || e.statusCode === 429 || e.statusCode >= 500;
        if (!retriable || attempt >= num) throw e;
        let seconds = attempt;
        if (e.statusCode === 429) seconds = (Number(e.response.headers['retry-after']) || 0) + 1;
        await timeout(seconds * 1000);
      }
    }
  }
}
