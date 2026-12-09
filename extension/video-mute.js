(() => {
  if (globalThis.coursePilotVideoMuteMounted) return;
  globalThis.coursePilotVideoMuteMounted = true;
  function mute(video) {
    if (video?.tagName === 'VIDEO' && !video.muted) video.muted = true;
  }
  document.addEventListener('play', event => mute(event.target), true);
  document.addEventListener('playing', event => mute(event.target), true);
  for (const video of document.querySelectorAll('video')) {
    if (!video.paused && !video.ended) mute(video);
  }
})();
