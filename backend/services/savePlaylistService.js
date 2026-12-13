const requestPromise = require("../utils/request");

// Creates a playlist for the signed-in user and adds the tracks to it. This uses
// POST /me/playlists and POST /playlists/{id}/items, which replace Spotify's removed
// /users/{id}/playlists and /playlists/{id}/tracks. Spotify adds at most 100 tracks a
// request, so the tracks are sent in groups of 100.
module.exports = async (access_token, id, name, description, tracks) => {

  let res = await requestPromise.post("https://api.spotify.com/v1/me/playlists", {
    headers: {
      "Authorization": `Bearer ${access_token}`
    },
    body: {
      name,
      description, 
    },
    json: true
  })


  let playlist_id = res.id;

  let tracksList = [];
  for (let item of tracks) {
    tracksList.push(`spotify:track:${item}`);
  }

  for (let i = 0; i < tracksList.length; i += 100) {
    await requestPromise.post(`https://api.spotify.com/v1/playlists/${playlist_id}/items`, {
      headers:{
        "Authorization": `Bearer ${access_token}`
      },
      body: {
        uris: tracksList.slice(i, i + 100)
      },
      json: true
    })
  }

  return;
}
