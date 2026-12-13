const requestPromise = require("./utils/request");
const fsPromise = require("fs").promises;
const { timeout } = require("./utils");
const { write } = require("fs");
const { time } = require("console");
const { retry } = require('./retry');
const { mapLimit } = require('./utils');

const RECCOBEATS_FEATURES = "https://api.reccobeats.com/v1/audio-features?ids=";


// Builds a "saved tracks" URL, leaving out a market that isn't known (like query-string did)
function tracksUrl(offset, market) {
  const params = new URLSearchParams({ limit: 50, offset });
  if (market !== undefined && market !== null) params.set("market", market);
  return "https://api.spotify.com/v1/me/tracks?" + params;
}

module.exports = {
  async profile (access_token) {
    let url = "https://api.spotify.com/v1/me"
    let response = await requestPromise.get(url, { headers: { 'Authorization': `Bearer ${access_token}`}});
    response = JSON.parse(response);
    return response;
  },
  async library(access_token, country, next) {
    const RETRIES = 5;
    let hrstart = process.hrtime();
    let url = tracksUrl(next, country);
  
    // Try this first request, if it fails, use retry after header to retry up to 5 times, then send error to client
    let response = await retry(RETRIES, access_token, url);
    let data = [response];
    response = JSON.parse(response);

    const TOTAL = response.total;
    // Make 50 requests each request asking for 50 songs, for a total of 2500 songs, if they exist
    let count = 0;
    for (let offset = next+50; count < 50; offset += 50) {
      url = tracksUrl(offset, country);
      // If the offset >= total, break the loop
      if (offset >= TOTAL) break;

      let res = await retry(RETRIES, access_token, url)
      data.push(res);
      count++;
    }

    for (let i = 0; i < data.length; i++) {
      data[i] = JSON.parse(data[i]);
    }
    let end = process.hrtime(hrstart);
    console.log(`Library-Execution time(hr): ${end[0]}s ${end[1] / 1000000}ms`);
    return data;
  },

  // Gets every artist in the library, for their genres. Spotify's "Get Several Artists"
  // endpoint (50 artists a request) is being removed for apps like this one, so when it
  // answers 403 or 404 this falls back to getting each artist on its own, 5 at a time.
  // The result keeps the old shape, [{artists: [...]}, ...], with null for an artist
  // Spotify doesn't have.
  async artists(access_token, library) {
    let artistSet = new Set();
    for (let req of library) {
      for (let item of req.items) {
        for (let artist of item.track.artists) {
          if (artist.id) artistSet.add(artist.id);
        }
      }
    }
    let ids = [...artistSet];
    let data = [];
    let severalArtists = true;
    for (let i = 0; i < ids.length; i += 50) {
      let batch = ids.slice(i, i + 50);
      if (severalArtists) {
        try {
          data.push(JSON.parse(await retry(5, access_token, "https://api.spotify.com/v1/artists?ids=" + batch.join(","))));
          continue;
        } catch (e) {
          if (e.statusCode !== 403 && e.statusCode !== 404) throw e;
          console.log("Get Several Artists isn't available, getting artists one at a time");
          severalArtists = false;
        }
      }
      let artists = await mapLimit(batch, 5, async (id) => {
        try {
          return JSON.parse(await retry(5, access_token, `https://api.spotify.com/v1/artists/${id}`));
        } catch (e) {
          if (e.statusCode === 404) return null;
          throw e;
        }
      });
      data.push({artists});
    }
    return data;
  },

  // Gets audio features (tempo, energy, danceability, valence, ...) for every track in
  // the library. Spotify no longer gives these to apps like this one (403 since November
  // 2024), so they come from ReccoBeats, which has the same values, needs no key and
  // takes 40 IDs a request. ReccoBeats knows many tracks under a different Spotify ID
  // (another release of the same recording), so tracks it misses by Spotify ID are
  // looked up again by ISRC, the recording's industry ID. Tracks it still doesn't know
  // are left out. If a request fails (after retries), the rest are skipped, so a
  // ReccoBeats outage leaves songs without features instead of failing or stalling the
  // login. The result keeps Spotify's shape, [{audio_features: [...]}, ...], with each
  // feature's id set to the user's Spotify track ID.
  async trackFeatures(access_token, library) {
    let isrcById = new Map();
    for (let req of library) {
      for (let item of req.items) {
        let id = item.track.linked_from ? item.track.linked_from.id : item.track.id;
        if (id) isrcById.set(id, item.track.external_ids && item.track.external_ids.isrc);
      }
    }

    let reccoBeatsFailed = false;
    // Looks up keys (Spotify IDs or ISRCs) 40 at a time; returns ReccoBeats' results
    let lookUp = async (keys) => {
      let batches = [];
      for (let i = 0; i < keys.length; i += 40) batches.push(keys.slice(i, i + 40));
      let results = await mapLimit(batches, 4, async (batch) => {
        if (reccoBeatsFailed) return [];
        try {
          return JSON.parse(await retry(3, null, RECCOBEATS_FEATURES + batch.join(","))).content;
        } catch (e) {
          console.log("ReccoBeats failed, skipping the rest of the audio features: ", e.message);
          reccoBeatsFailed = true;
          return [];
        }
      });
      return results.flat();
    };

    let features = new Map();
    for (let f of await lookUp([...isrcById.keys()])) {
      let id = f.href.split("/").pop();
      if (isrcById.has(id)) features.set(id, {...f, id});
    }

    let idsByIsrc = new Map();
    for (let [id, isrc] of isrcById) {
      if (features.has(id) || !isrc) continue;
      if (!idsByIsrc.has(isrc)) idsByIsrc.set(isrc, []);
      idsByIsrc.get(isrc).push(id);
    }
    for (let f of await lookUp([...idsByIsrc.keys()])) {
      for (let id of idsByIsrc.get(f.isrc) || []) {
        if (!features.has(id)) features.set(id, {...f, id});
      }
    }

    return [{audio_features: [...features.values()]}];
  },

}

async function main() {
  const access_token = process.env.SPOTIFY_ACCESS_TOKEN;

  let lib = await module.exports.library(access_token, "US", 0);
  let a = await module.exports.artists(access_token, lib);
  let t = await module.exports.trackFeatures(access_token, lib);

  await fsPromise.writeFile('./data/library-raw.json', JSON.stringify(lib));
  await fsPromise.writeFile('./data/artists-raw.json', JSON.stringify(a));
  await fsPromise.writeFile('./data/trackfeatures-raw.json', JSON.stringify(t));
}

// main().then().catch();
