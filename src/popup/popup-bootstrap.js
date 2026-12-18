(function bootstrapPopup() {
  const surface = new URLSearchParams(location.search).get("surface") === "sidepanel" ? "sidepanel" : "popup";
  document.documentElement.dataset.surface = surface;
  document.body.dataset.surface = surface;
  performance.mark("popup:shell");

  const notice = document.querySelector("#startupNotice");
  const retry = document.querySelector("#startupRetry");
  retry.addEventListener("click", () => location.reload());
  let startupReady = false;
  let settingsReady = false;
  let settingsClickQueued = false;
  document.addEventListener("click", event => {
    if (settingsReady || !event.target.closest("#settingsButton")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    settingsClickQueued = true;
  }, true);
  globalThis.cookieControllerSettingsReady = () => {
    settingsReady = true;
    if (settingsClickQueued) {
      settingsClickQueued = false;
      document.querySelector("#settingsButton")?.click();
    }
  };

  function offerRetry(failed) {
    const slowMessage = document.querySelector("#startupSlow");
    const errorMessage = document.querySelector("#startupFailed");
    // The app's locale catalog may itself be the resource that is still loading.
    if (!document.querySelector("#languageSelect").options.length) {
      slowMessage.textContent = chrome.i18n.getMessage("m_loading_is_taking_longer_than_usual_8192859") || slowMessage.textContent;
      errorMessage.textContent = chrome.i18n.getMessage("m_could_not_load_cookie_controller_9e333d37") || errorMessage.textContent;
      retry.textContent = chrome.i18n.getMessage("m_retry_8036af59") || retry.textContent;
    }
    slowMessage.hidden = failed;
    errorMessage.hidden = !failed;
    notice.classList.toggle("is-error", failed);
    notice.classList.toggle("is-warning", !failed);
    notice.hidden = false;
  }

  // Start after parsing without making the module graph a document parser dependency.
  (async () => {
    const timer = setTimeout(() => {
      if (!startupReady) offerRetry(false);
    }, 5000);
    try {
      const { initializePopup } = await import("./popup.js");
      performance.mark("popup:modules");
      await initializePopup();
      performance.mark("popup:ready");
      startupReady = true;
      notice.hidden = true;
    } catch {
      performance.mark("popup:failed");
      offerRetry(true);
    } finally {
      clearTimeout(timer);
    }
  })();
}());
