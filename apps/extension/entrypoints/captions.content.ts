export default defineContentScript({
  matches: ['https://meet.google.com/*'],
  registration: 'runtime',
  main() {
    // Caption observation is not implemented or registered at this stage.
  },
});
