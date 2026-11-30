(function () {
  var player = document.querySelector('audio[data-shared-story]');
  if (!player) return;

  fetch('/assets/audio/manifest.json', { cache: 'no-cache' }).then(function (response) {
    if (!response.ok) throw new Error('Narration manifest unavailable');
    return response.json();
  }).then(function (manifest) {
    var voices = manifest.stories?.[player.dataset.sharedStory]?.voices || {};
    var track = voices.ava || Object.values(voices)[0];
    if (!track?.file) return;
    var audioDirectory = new URL('/assets/audio/', location.origin);
    var source = new URL(track.file, audioDirectory);
    if (source.origin !== audioDirectory.origin || !source.pathname.startsWith(audioDirectory.pathname)) return;
    if (track.hash) source.searchParams.set('v', track.hash);
    player.addEventListener('error', function () { player.hidden = true; });
    player.src = source.href;
    player.hidden = false;
  }).catch(function () { /* The link to the PHEME reader offers browser narration. */ });
})();
