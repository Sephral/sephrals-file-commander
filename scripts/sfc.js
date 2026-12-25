import {countFeature, markUsed, registerUsage} from "./usage.mjs";
import {registerDebugMenu, registerDebugProvider, saveDebugFile as saveSharedDebugFile} from "./debug-file.mjs";
import {registerHubModule} from "./hub.mjs";
import {registerTools} from "./menu.mjs";
import {registerTips, renderTip, tipUsed} from "./tips.mjs";
import {commanderTips} from "./commander-tips.js";
import {sampleBlocked} from "./samples.mjs";
import {sampleWindows} from "./sample-windows.js";

const MODULE_ID = "sephrals-file-commander";
const DEFAULT_SCENE_CONTROL = "tokens";
const STATE_SETTING = "windowState";
const RESTORE_STATE_SETTING = "restoreLastSession";
const SHOW_SCENE_CONTROL_SETTING = "showSceneControlButton";
const UI_LANGUAGE_SETTING = "uiLanguage";
const DEFAULT_LEFT_SOURCE_SETTING = "defaultLeftSource";
const DEFAULT_RIGHT_SOURCE_SETTING = "defaultRightSource";
const ACKNOWLEDGED_VERSIONS_SETTING = "acknowledgedVersions";
const WEBP_ON_UPLOAD_SETTING = "webpOnUpload";
const WEBP_QUALITY_SETTING = "webpQuality";
const DEFAULT_WEBP_QUALITY = 0.85;
// Raster images that convert to WebP on upload. GIF and animated PNG stay as they are, SVG and videos too.
const WEBP_SOURCE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "bmp"]);
// Files the operating systems leave in folders, never worth uploading.
const JUNK_FILE_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
// The Foundry version the module was verified against (see the self-test).
const TESTED_VERSIONS = Object.freeze({core: "14.371"});
const SUPPORTED_UI_LANGUAGES = Object.freeze(["en", "de"]);
const DEFAULT_UI_LANGUAGE = "en";
// The Forge serves the user's Assets Library through this extra FilePicker source.
const FORGE_SOURCE = "forgevtt";
const WRITABLE_SOURCES = new Set(["data", "s3", FORGE_SOURCE]);
const ABSOLUTE_URL_PATTERN = /^(?:https?:)?\/\//i;
const HOTKEY_PRECEDENCE = CONST.KEYBINDING_PRECEDENCE.NORMAL;
// Selection changes save the window state only after the key presses settle.
const STATE_SAVE_DELAY = 300;
const MODULE_TRANSLATION_CACHE = new Map();
let MODULE_TRANSLATION_LOAD = null;

let fileCommanderApp = null;

Hooks.once("init", () => {
  registerHubModule({moduleId: MODULE_ID, tested: TESTED_VERSIONS});
  registerTools(MODULE_ID, {tools: [{control: "fileCommander.*", title: () => localize("SFC.Controls.Menu"), category: "tech", order: 50}]});
  registerTips(MODULE_ID, commanderTips({canUpload: canUploadFiles}));
  game.settings.register(MODULE_ID, STATE_SETTING, {
    scope: "client",
    config: false,
    type: Object,
    default: {}
  });

  game.settings.register(MODULE_ID, UI_LANGUAGE_SETTING, {
    name: game.i18n.localize("SFC.Settings.Language.Name"),
    hint: game.i18n.localize("SFC.Settings.Language.Hint"),
    scope: "client",
    config: true,
    type: String,
    default: "default",
    choices: {
      default: game.i18n.localize("SFC.Language.Default"),
      de: game.i18n.localize("SFC.Language.De"),
      en: game.i18n.localize("SFC.Language.En")
    },
    onChange: () => {
      void ensureModuleTranslationsLoaded().then(() => refreshLocalizedUi());
    }
  });

  game.settings.register(MODULE_ID, RESTORE_STATE_SETTING, {
    name: localize("SFC.Settings.RestoreState.Name"),
    hint: localize("SFC.Settings.RestoreState.Hint"),
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: value => {
      if ( !value ) void game.settings.set(MODULE_ID, STATE_SETTING, {});
    }
  });

  game.settings.register(MODULE_ID, SHOW_SCENE_CONTROL_SETTING, {
    name: localize("SFC.Settings.SceneControl.Name"),
    hint: localize("SFC.Settings.SceneControl.Hint"),
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => ui.controls?.render({reset: true})?.catch?.(() => {})
  });

  game.settings.register(MODULE_ID, DEFAULT_LEFT_SOURCE_SETTING, {
    name: localize("SFC.Settings.DefaultLeft.Name"),
    hint: localize("SFC.Settings.DefaultLeft.Hint"),
    scope: "client",
    config: true,
    type: String,
    choices: storageChoices(),
    default: "data"
  });

  game.settings.register(MODULE_ID, DEFAULT_RIGHT_SOURCE_SETTING, {
    name: localize("SFC.Settings.DefaultRight.Name"),
    hint: localize("SFC.Settings.DefaultRight.Hint"),
    scope: "client",
    config: true,
    type: String,
    choices: storageChoices(),
    default: "public"
  });

  game.settings.register(MODULE_ID, WEBP_ON_UPLOAD_SETTING, {
    name: localize("SFC.Settings.WebpOnUpload.Name"),
    hint: localize("SFC.Settings.WebpOnUpload.Hint"),
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => refreshWebpOption()
  });

  game.settings.register(MODULE_ID, WEBP_QUALITY_SETTING, {
    name: localize("SFC.Settings.WebpQuality.Name"),
    hint: localize("SFC.Settings.WebpQuality.Hint"),
    scope: "client",
    config: true,
    type: Number,
    range: {min: 0.5, max: 1, step: 0.05},
    default: DEFAULT_WEBP_QUALITY,
    onChange: () => refreshWebpOption()
  });

  game.settings.register(MODULE_ID, ACKNOWLEDGED_VERSIONS_SETTING, {
    scope: "client",
    config: false,
    type: String,
    default: ""
  });

  game.settings.registerMenu(MODULE_ID, "openFileCommander", {
    name: localize("SFC.Settings.Menu.Name"),
    label: localize("SFC.Settings.Menu.Label"),
    hint: localize("SFC.Settings.Menu.Hint"),
    icon: "fa-solid fa-table-columns",
    type: SFCOpenMenu,
    restricted: false
  });

  game.settings.registerMenu(MODULE_ID, "selfTest", {
    name: localize("SFC.SelfTest.Title"),
    label: localize("SFC.SelfTest.Run"),
    hint: localize("SFC.SelfTest.Hint"),
    icon: "fa-solid fa-stethoscope",
    type: SFCSelfTestMenu,
    restricted: true
  });

  registerDebugMenu(MODULE_ID, {
    name: localize("SFC.Debug.Title"),
    label: localize("SFC.Debug.Save"),
    hint: localize("SFC.Debug.Hint")
  });
  registerDebugProvider({
    moduleId: MODULE_ID,
    label: () => localize("SFC.Debug.Entry"),
    notice: file => localize("SFC.Debug.Saved", {file}),
    recent: describeDebugState
  });

  registerUsage(MODULE_ID, {
    features: ["entryCopied", "filesUploaded", "folderCreated", "pathCopied", "fileOpened", "keyCommand", "selfTestRun", "folderUploaded", "webpOnUpload", "gridView"],
    settings: [SHOW_SCENE_CONTROL_SETTING, RESTORE_STATE_SETTING, DEFAULT_LEFT_SOURCE_SETTING, WEBP_ON_UPLOAD_SETTING]
  });

  game.keybindings.register(MODULE_ID, "openFileCommander", {
    name: localize("SFC.Settings.Menu.Label"),
    hint: localize("SFC.Settings.Menu.Hint"),
    editable: [
      {
        key: "KeyO",
        modifiers: ["CONTROL", "SHIFT"]
      }
    ],
    precedence: HOTKEY_PRECEDENCE,
    onDown: () => {
      openFileCommander();
      return true;
    }
  });
});

Hooks.once("ready", () => {
  void ensureModuleTranslationsLoaded().then(() => noticeNewVersions());
  const module = game.modules?.get?.(MODULE_ID);
  if ( module ) module.api = {
    open: openFileCommander,
    runSelfTest,
    // One file for all of Sephral's modules, without a message id about their latest picture
    saveDebugFile: messageId => saveSharedDebugFile(messageId ?? null, {moduleId: MODULE_ID}),
    // Windows and questions filled with made up data, nothing is saved (used by the translator and for testing)
    samples: () => sampleWindows({
      App: SFCFileCommanderApp,
      localize,
      overwriteDialog,
      newFolderContent,
      audioContent,
      moduleId: MODULE_ID
    })
  };
});

Hooks.on("getSceneControlButtons", controls => {
  if ( !game.user?.isGM ) return;
  if ( !game.settings.get(MODULE_ID, SHOW_SCENE_CONTROL_SETTING) ) return;

  controls.fileCommander = {
    name: "fileCommander",
    title: localize("SFC.Controls.Title"),
    icon: "fa-solid fa-table-columns",
    visible: true,
    order: Object.keys(controls).length,
    activeTool: "open",
    onChange: (_event, active) => {
      if ( active ) toggleFileCommanderFromSceneControl();
    },
    tools: {
      open: {
        name: "open",
        title: localize("SFC.Controls.Open"),
        icon: "fa-solid fa-folder-open",
        order: 0,
        button: true,
        visible: true,
        onChange: (_event, active) => {
          if ( active ) toggleFileCommanderFromSceneControl();
        }
      }
    }
  };
});

Hooks.on("canvasReady", () => {
  installSceneControlClickFallback();
});

Hooks.on("renderSceneControls", () => {
  installSceneControlClickFallback();
});

function installSceneControlClickFallback() {
  if ( getFoundryGeneration() < 14 ) return;

  const button = document.querySelector("[data-control='fileCommander']");
  if ( !button ) return;
  if ( button.dataset.sfcClickFallbackInstalled === "true" ) return;

  button.dataset.sfcClickFallbackInstalled = "true";
  button.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    void toggleFileCommanderFromSceneControl();
  });
}

// On v13 one click on the control reports the control and its tool, so a window that is still opening stays open.
function toggleFileCommanderFromSceneControl() {
  if ( fileCommanderApp ) {
    const app = fileCommanderApp;
    scheduleSceneControlRestore();
    if ( !app.rendered ) return app;
    return app.close({ force: true });
  }

  const app = openFileCommander();
  scheduleSceneControlRestore();
  return app;
}

function scheduleSceneControlRestore() {
  if ( typeof ui?.controls?.activate !== "function" ) return;
  if ( !ui.controls.controls?.[DEFAULT_SCENE_CONTROL] ) return;

  window.setTimeout(() => {
    if ( ui.controls.control?.name === DEFAULT_SCENE_CONTROL ) return;
    ui.controls.activate({ control: DEFAULT_SCENE_CONTROL });
  }, 25);
}

function openFileCommander() {
  // The server refuses every browse request without this permission, so the commander would only show errors.
  if ( !canBrowseFiles() ) {
    ui.notifications?.warn(localize("SFC.Error.NoBrowsePermission"));
    return null;
  }

  markUsed(MODULE_ID);
  if ( !fileCommanderApp ) fileCommanderApp = new SFCFileCommanderApp();
  const app = fileCommanderApp;
  const open = app.rendered;
  void app.render({force: true}).then(() => {
    if ( open ) app.bringToFront?.();
  });
  return app;
}

function getFoundryGeneration() {
  const releaseGeneration = Number(game.release?.generation ?? NaN);
  if ( Number.isFinite(releaseGeneration) ) return releaseGeneration;

  const versionGeneration = Number.parseInt(String(game.version ?? "").split(".")[0] ?? "", 10);
  return Number.isFinite(versionGeneration) ? versionGeneration : 0;
}

// The global FilePicker is deprecated since v13. The configured implementation also covers replacements such as The Forge.
function getFilePickerClass() {
  return globalThis.foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
}

function canBrowseFiles() {
  return game.user?.can("FILES_BROWSE") === true;
}

// Uploads, copies and new folders all write through the upload route or createDirectory.
// The Mac has no Ctrl habit: Cmd+C, Cmd+R and Cmd+U do what Ctrl+C, Ctrl+R and Ctrl+U do there (Ctrl keeps working).
function isMacPlatform() {
  const nav = globalThis.navigator;
  return /mac/i.test(String(nav?.userAgentData?.platform ?? nav?.platform ?? ""));
}

function isCommandKey(event, mac = isMacPlatform()) {
  return event.ctrlKey === true || (mac && event.metaKey === true);
}

// The function bar names the key the user presses: Cmd on a Mac.
function commandKeyLabel(key, mac = isMacPlatform()) {
  return mac ? String(key).replace(/^Ctrl\+/, "Cmd+") : key;
}

// FilePicker.upload resolves to the server's answer, which always names the stored path. false (the server refused,
// Foundry already showed its message), undefined (too large, no usable answer) and {} (the request failed) are all
// failures, however the upload looked from the outside.
function uploadSucceeded(result) {
  return typeof result?.path === "string" && result.path.length > 0;
}

function canUploadFiles() {
  return game.user?.can("FILES_UPLOAD") === true;
}

const {ApplicationV2, HandlebarsApplicationMixin} = foundry.applications.api;

// One pane's markup, used for the left and the right pane through a partial of file-commander.html.
const PANE_TEMPLATE = `modules/${MODULE_ID}/templates/pane.html`;

// The commander's buttons in the function bar, by their data-action. ApplicationV2 calls them with the window as this.
const TOOLBAR_ACTIONS = ["view", "copy", "upload", "upload-folder", "mkdir", "refresh", "switch-pane", "copy-path"];

// Settings menu buttons that open no window of their own.
class SFCOpenMenu extends ApplicationV2 {
  render() {
    openFileCommander();
    return this;
  }
}

class SFCSelfTestMenu extends ApplicationV2 {
  render() {
    if ( game.user?.isGM ) void runSelfTest();
    return this;
  }
}

class SFCFileCommanderApp extends HandlebarsApplicationMixin(ApplicationV2) {
  // Counts a feature unless this is a sample window.
  #count(feature) {
    if ( this.isSample ) return;
    countFeature(MODULE_ID, feature);
    tipUsed(MODULE_ID, feature);
  }

  #queueStateSave = foundry.utils.debounce(() => void this.#saveState(), STATE_SAVE_DELAY);

  #audioPreview = null;

  #settingsButton = null;

  // The running upload, shown as a bar over the window: {done, total, name, run}. A render keeps showing it.
  #progress = null;

  #thumbObserver = null;

  constructor(options = {}) {
    super(options);
    this.session = this.#loadState();
    this.#ensurePaneDefaults("left");
    this.#ensurePaneDefaults("right");
  }

  static DEFAULT_OPTIONS = {
    id: MODULE_ID,
    classes: ["sfc-window"],
    window: {title: "SFC.Title", icon: "fa-solid fa-table-columns", resizable: true},
    position: {width: 1360, height: 820},
    actions: {
      openSettings: () => void openModuleSettings(),
      ...Object.fromEntries(TOOLBAR_ACTIONS.map(action => [action, function(event, target) {
        return this._onToolbarAction(event, target);
      }]))
    }
  };

  static PARTS = {
    main: {template: `modules/${MODULE_ID}/templates/file-commander.html`, templates: [PANE_TEMPLATE]}
  };

  // The module language may differ from Foundry's, so the title is localized here instead of by the frame.
  get title() {
    return localize("SFC.Title");
  }

  // A gear in the title bar opens the module settings. Players only get it when the module has settings for them.
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const close = frame?.querySelector?.('.window-header [data-action="close"]');
    if ( close && hasOwnSettings() ) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "header-control icon fa-solid fa-gear";
      button.dataset.action = "openSettings";
      close.before(button);
      this.#settingsButton = button;
      this.#labelSettingsButton();
    }
    return frame;
  }

  // Labelled again on every render, the commander can switch its language while it is open.
  #labelSettingsButton() {
    const button = this.#settingsButton;
    if ( !button ) return;
    const label = localize("SFC.Toolbar.Settings");
    button.dataset.tooltip = label;
    button.setAttribute("aria-label", label);
  }

  async _prepareContext(_options) {
    await this.#ensurePaneLoaded("left");
    await this.#ensurePaneLoaded("right");

    return {
      labels: {
        copy: localize("SFC.Toolbar.Copy"),
        upload: localize("SFC.Toolbar.Upload"),
        mkdir: localize("SFC.Toolbar.NewFolder"),
        source: localize("SFC.Pane.Source"),
        bucket: localize("SFC.Pane.Bucket"),
        path: localize("SFC.Pane.Path"),
        refresh: localize("SFC.Toolbar.Refresh"),
        switchPane: localize("SFC.Toolbar.SwitchPane"),
        name: localize("SFC.Column.Name"),
        ext: localize("SFC.Column.Extension"),
        type: localize("SFC.Column.Type"),
        root: localize("SFC.Pane.Home"),
        up: localize("SFC.Pane.Up"),
        empty: localize("SFC.Pane.Empty"),
        webp: localize("SFC.Upload.Webp", {quality: Math.round(webpQuality() * 100)})
      },
      webpChecked: webpEnabled(),
      canUpload: this.#canUpload(),
      commandBar: this.#buildCommandBar(),
      status: this.#statusText(),
      panes: {
        left: this.#serializePane("left"),
        right: this.#serializePane("right")
      }
    };
  }

  // The window element stays across renders, so the keyboard listener is added once.
  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element.tabIndex = 0;
    this.element.addEventListener("keydown", event => void this.#onKeyDown(event));
  }

  // Every render replaces the content, so its listeners are added again.
  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    this.#labelSettingsButton();
    renderTip(root.querySelector(".window-content"), MODULE_ID, {app: this});
    for ( const pane of root.querySelectorAll(".sfc-pane") ) pane.addEventListener("mousedown", event => this.#onPaneMouseDown(event));
    for ( const form of root.querySelectorAll(".sfc-path-row") ) form.addEventListener("submit", event => void this.#onPathSubmit(event));
    for ( const select of root.querySelectorAll("select[name='source']") ) select.addEventListener("change", event => void this.#onSourceChange(event));
    for ( const select of root.querySelectorAll("select[name='bucket']") ) select.addEventListener("change", event => void this.#onBucketChange(event));
    for ( const entry of root.querySelectorAll(".sfc-entry") ) {
      entry.addEventListener("click", event => void this.#onEntryClick(event));
      entry.addEventListener("dblclick", event => void this.#onEntryDoubleClick(event));
    }
    for ( const button of root.querySelectorAll(".sfc-view-toggle") ) button.addEventListener("click", event => void this.#onViewToggle(event));
    for ( const pane of root.querySelectorAll(".sfc-pane") ) {
      for ( const type of ["dragenter", "dragover"] ) pane.addEventListener(type, event => this.#onPaneDragOver(event));
      pane.addEventListener("dragleave", event => this.#onPaneDragLeave(event));
      pane.addEventListener("drop", event => void this.#onPaneDrop(event));
    }
    for ( const box of root.querySelectorAll(".sfc-webp-option input") ) box.addEventListener("change", event => {
      if ( this.isSample ) {
        event.currentTarget.checked = webpEnabled();
        sampleBlocked();
        return;
      }
      void game.settings.set(MODULE_ID, WEBP_ON_UPLOAD_SETTING, event.currentTarget.checked === true);
    });
    this.#observeThumbnails();
    this.#showProgress();

    // A render rebuilds both lists scrolled to the top, so bring the selected rows back into view.
    window.setTimeout(() => {
      for ( const row of root.querySelectorAll(".sfc-entry.is-selected") ) row.scrollIntoView?.({block: "nearest"});
    }, 0);
    this.#focusAppElement();
  }

  async close(options) {
    this.#thumbObserver?.disconnect?.();
    this.#thumbObserver = null;
    if ( this.#progress?.run ) this.#progress.run.cancelled = true;
    this.#queueStateSave.cancel?.();
    await this.#saveState();
    if ( fileCommanderApp === this ) fileCommanderApp = null;
    return super.close(options);
  }

  // Only entries that work are shown. F4, F6 and F8 are not on the bar: Foundry has no client API to edit, move or
  // delete files, so those keys do nothing. Without the upload permission the write commands are left out too.
  #canUpload() {
    return this.sample ? !this.sample.readOnly : canUploadFiles();
  }

  // A running upload for a sample window: the bar over the window, nothing runs behind it.
  set sampleProgress(progress) {
    this.#progress = progress;
  }

  #buildCommandBar() {
    const canUpload = this.#canUpload();
    const commands = [
      { key: "F3", label: localize("SFC.Command.View"), action: "view" },
      { key: "F5", label: localize("SFC.Command.Copy"), action: "copy", write: true },
      { key: "F7", label: localize("SFC.Command.Mkdir"), action: "mkdir", write: true },
      { key: "Tab", label: localize("SFC.Command.Switch"), action: "switch-pane" },
      { key: commandKeyLabel("Ctrl+U"), label: localize("SFC.Command.Upload"), action: "upload", write: true },
      { key: commandKeyLabel("Ctrl+Shift+U"), label: localize("SFC.Command.UploadFolder"), action: "upload-folder", write: true },
      { key: commandKeyLabel("Ctrl+C"), label: localize("SFC.Command.CopyPath"), action: "copy-path" }
    ];
    return commands.filter(command => canUpload || !command.write).map(({write, ...command}) => command);
  }

  #statusText() {
    const selection = this.#getSelectedEntry(this.#getActivePaneKey());
    if ( !selection ) return localize("SFC.Status.None");
    return localize("SFC.Status.Selection", {selection: selection.isParent ? selection.label : selection.path});
  }

  #loadState() {
    if ( !game.settings.get(MODULE_ID, RESTORE_STATE_SETTING) ) {
      return {
        activePane: "left",
        panes: {}
      };
    }

    const stored = foundry.utils.deepClone(game.settings.get(MODULE_ID, STATE_SETTING) ?? {});
    return {
      activePane: stored.activePane === "right" ? "right" : "left",
      panes: stored.panes ?? {}
    };
  }

  #ensurePaneDefaults(side) {
    const availableStorage = this.#storageOptions();
    const pane = this.session.panes[side] ?? {};
    const defaultSource = configuredDefaultSource(side, availableStorage);
    const source = availableStorage.includes(pane.source) ? pane.source : defaultSource;

    this.session.panes[side] = {
      source,
      bucket: pane.bucket ?? this.#defaultBucket(),
      path: normalizePath(pane.path),
      selectedPath: pane.selectedPath ?? "",
      view: pane.view === "grid" ? "grid" : "list",
      entries: Array.isArray(pane.entries) ? pane.entries : [],
      directoryCount: 0,
      fileCount: 0,
      error: "",
      loaded: false
    };
  }

  async #saveState() {
    if ( this.isSample ) return;
    if ( !game.settings.get(MODULE_ID, RESTORE_STATE_SETTING) ) return;
    const payload = {
      activePane: this.session.activePane,
      panes: {
        left: this.#extractPersistedPane("left"),
        right: this.#extractPersistedPane("right")
      }
    };
    await game.settings.set(MODULE_ID, STATE_SETTING, payload);
  }

  #extractPersistedPane(side) {
    const pane = this.session.panes[side];
    return {
      source: pane.source,
      bucket: pane.bucket,
      path: pane.path,
      selectedPath: pane.selectedPath,
      view: pane.view
    };
  }

  #serializePane(side) {
    const pane = this.session.panes[side];
    return {
      title: this.#paneTitle(side),
      activeClass: this.session.activePane === side ? "is-active" : "",
      storageLabel: storageLabel(pane.source),
      path: pane.path || "/",
      error: pane.error ? `${localize("SFC.Pane.ErrorPrefix")}: ${pane.error}` : "",
      showBucket: pane.source === "s3",
      sourceOptions: this.#storageOptions().map(value => ({
        value,
        label: storageLabel(value),
        selected: value === pane.source
      })),
      bucketOptions: this.#bucketOptions().map(value => ({
        value,
        label: value || "-",
        selected: value === pane.bucket
      })),
      grid: pane.view === "grid",
      viewLabel: localize(pane.view === "grid" ? "SFC.Pane.ViewList" : "SFC.Pane.ViewGrid"),
      viewIcon: pane.view === "grid" ? "fa-list" : "fa-table-cells",
      entries: pane.entries.map(entry => ({
        ...entry,
        ...(pane.view === "grid" ? thumbnailInfo(entry) : {}),
        cssClass: [
          entry.type === "directory" ? "is-directory" : "is-file",
          entry.path === pane.selectedPath ? "is-selected" : "",
          entry.isParent ? "is-parent" : ""
        ].filter(Boolean).join(" ")
      })),
      summary: localize("SFC.Pane.Summary", {
        dirs: pane.directoryCount,
        files: pane.fileCount
      })
    };
  }

  #paneTitle(side) {
    return side === "left" ? localize("SFC.Pane.Left") : localize("SFC.Pane.Right");
  }

  #getActivePaneKey() {
    return this.session.activePane === "right" ? "right" : "left";
  }

  #getOtherPaneKey() {
    return this.#getActivePaneKey() === "left" ? "right" : "left";
  }

  #getSelectedEntry(side) {
    const pane = this.session.panes[side];
    return pane.entries.find(entry => entry.path === pane.selectedPath) ?? null;
  }

  #getSelectedIndex(side) {
    const pane = this.session.panes[side];
    return pane.entries.findIndex(entry => entry.path === pane.selectedPath);
  }

  #storageOptions() {
    return availableStorages();
  }

  #bucketOptions() {
    return Array.from(game.data.files?.s3?.buckets ?? []);
  }

  #defaultBucket() {
    return this.#bucketOptions()[0] ?? "";
  }

  #paneSupportsWrite(pane) {
    return WRITABLE_SOURCES.has(pane.source);
  }

  async #ensurePaneLoaded(side) {
    const pane = this.session.panes[side];
    if ( pane.loaded ) return;
    await this.#browsePane(side, pane.path, {keepSelection: true});
  }

  async #browsePane(side, path, {keepSelection = false} = {}) {
    const pane = this.session.panes[side];
    const target = normalizePath(toStoragePath(pane.source, path));

    try {
      if ( pane.source === "s3" && !pane.bucket ) {
        throw new Error(localize("SFC.Error.MissingBucket"));
      }

      const result = await this.#browseRaw(pane.source, target, pane.bucket);
      pane.path = normalizePath(toStoragePath(pane.source, result.target ?? target));
      pane.entries = this.#mapEntries(pane.path, result);
      pane.directoryCount = pane.entries.filter(entry => entry.type === "directory" && !entry.isParent).length;
      pane.fileCount = pane.entries.filter(entry => entry.type === "file").length;
      pane.error = "";
      pane.loaded = true;

      if ( !keepSelection || !pane.entries.some(entry => entry.path === pane.selectedPath) ) {
        pane.selectedPath = pane.entries[0]?.path ?? "";
      }
    } catch (error) {
      pane.entries = [];
      pane.directoryCount = 0;
      pane.fileCount = 0;
      pane.error = error.message ?? String(error);
      pane.loaded = true;
    }

    await this.#saveState();
  }

  async #browseRaw(source, target, bucket) {
    if ( this.sample ) return this.sample.browse(source, target, bucket);
    const options = {};
    if ( source === "s3" && bucket ) options.bucket = bucket;
    return getFilePickerClass().browse(source, target, options);
  }

  #mapEntries(currentPath, result) {
    const entries = [];

    if ( currentPath ) {
      entries.push({
        path: parentPath(currentPath),
        label: "[..]",
        name: "..",
        extension: "",
        type: "directory",
        typeLabel: localize("SFC.Entry.Parent"),
        isParent: true
      });
    }

    const directories = Array.from(result.dirs ?? [])
      .map(path => {
        const name = decodeName(baseName(path) || path);
        return {
          path,
          label: `[${name}]`,
          name,
          extension: "",
          type: "directory",
          typeLabel: localize("SFC.Entry.Directory"),
          isParent: false
        };
      })
      .sort(compareEntries);

    const files = Array.from(result.files ?? [])
      .map(path => {
        const name = decodeName(baseName(path) || path);
        return {
          path,
          label: name,
          name,
          extension: fileExtension(name),
          type: "file",
          typeLabel: localize("SFC.Entry.File"),
          isParent: false
        };
      })
      .sort(compareEntries);

    return entries.concat(directories, files);
  }

  async _onToolbarAction(event, target) {
    event.preventDefault();
    const action = target.dataset.action;

    try {
      if ( action === "view" ) await this.#viewSelection();
      if ( action === "copy" ) await this.#copySelectionToOtherPane();
      if ( action === "upload" ) await this.#uploadIntoActivePane();
      if ( action === "upload-folder" ) await this.#uploadFolderIntoActivePane();
      if ( action === "mkdir" ) await this.#createDirectoryInActivePane();
      if ( action === "copy-path" ) await this.#copySelectedPath();
      if ( action === "refresh" ) await this.#refreshPanes();
      if ( action === "switch-pane" ) {
        this.#switchPane();
        this.#applySelectionChange();
      }
    } catch (error) {
      this.#notifyError(error);
    }
  }

  #onPaneMouseDown(event) {
    const target = event.target;
    if ( target instanceof HTMLElement && target.closest("input, textarea, select") ) return;
    const side = event.currentTarget.dataset.pane;
    if ( side !== "left" && side !== "right" ) return;
    this.session.activePane = side;
    this.#syncSelectionDisplay();
  }

  async #onPathSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const side = form.dataset.pane;
    const input = form.querySelector("input[name='path']");
    this.session.activePane = side;

    try {
      await this.#browsePane(side, input?.value ?? "");
      this.render();
    } catch (error) {
      this.#notifyError(error);
    }
  }

  async #onSourceChange(event) {
    const side = event.currentTarget.dataset.pane;
    const pane = this.session.panes[side];
    pane.source = event.currentTarget.value;
    pane.bucket = pane.source === "s3" ? (pane.bucket || this.#defaultBucket()) : "";
    pane.path = "";
    pane.loaded = false;
    pane.selectedPath = "";
    this.session.activePane = side;

    await this.#browsePane(side, "");
    this.render();
  }

  async #onBucketChange(event) {
    const side = event.currentTarget.dataset.pane;
    const pane = this.session.panes[side];
    pane.bucket = event.currentTarget.value;
    pane.path = "";
    pane.loaded = false;
    pane.selectedPath = "";
    this.session.activePane = side;

    await this.#browsePane(side, "");
    this.render();
  }

  async #onEntryClick(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const side = button.dataset.pane;
    this.session.panes[side].selectedPath = button.dataset.path;
    this.session.activePane = side;
    this.#applySelectionChange();
  }

  async #onEntryDoubleClick(event) {
    event.preventDefault();
    const button = event.currentTarget;
    const side = button.dataset.pane;
    const path = button.dataset.path;
    this.session.activePane = side;
    this.session.panes[side].selectedPath = path;

    try {
      await this.#activateSelectedEntry(side);
    } catch (error) {
      this.#notifyError(error);
    }
  }

  async #onKeyDown(event) {
    if ( !this.#shouldHandleNavigationKey(event) ) return;
    const activePane = this.#getActivePaneKey();

    // Commands by key, not the navigation keys: shows whether the Commander keys are used.
    if ( ["F3", "F5", "F7"].includes(event.key) || (isCommandKey(event) && ["c", "r", "u"].includes(event.key?.toLowerCase())) ) {
      this.#count("keyCommand");
    }

    if ( event.key === "Tab" ) {
      consumeKeyEvent(event);
      this.#switchPane();
      this.#applySelectionChange();
      return;
    }

    // In a thumbnail grid the arrows walk the grid, Backspace and Enter still go up and open.
    const grid = this.session.panes[activePane].view === "grid";
    if ( grid && ["ArrowLeft", "ArrowRight"].includes(event.key) ) {
      consumeKeyEvent(event);
      this.#moveSelection(activePane, event.key === "ArrowLeft" ? -1 : 1);
      this.#applySelectionChange();
      return;
    }

    if ( event.key === "ArrowUp" ) {
      consumeKeyEvent(event);
      this.#moveSelection(activePane, grid ? -this.#gridColumns(activePane) : -1);
      this.#applySelectionChange();
      return;
    }

    if ( event.key === "ArrowDown" ) {
      consumeKeyEvent(event);
      this.#moveSelection(activePane, grid ? this.#gridColumns(activePane) : 1);
      this.#applySelectionChange();
      return;
    }

    if ( event.key === "Home" ) {
      consumeKeyEvent(event);
      this.#selectAbsoluteIndex(activePane, 0);
      this.#applySelectionChange();
      return;
    }

    if ( event.key === "End" ) {
      consumeKeyEvent(event);
      this.#selectAbsoluteIndex(activePane, this.session.panes[activePane].entries.length - 1);
      this.#applySelectionChange();
      return;
    }

    if ( event.key === "Backspace" ) {
      consumeKeyEvent(event);
      await this.#browsePane(activePane, parentPath(this.session.panes[activePane].path));
      this.render();
      return;
    }

    if ( event.key === "ArrowLeft" ) {
      consumeKeyEvent(event);
      await this.#browsePane(activePane, parentPath(this.session.panes[activePane].path));
      this.render();
      return;
    }

    if ( event.key === "ArrowRight" ) {
      consumeKeyEvent(event);
      try {
        await this.#activateSelectedEntry(activePane);
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key === "Enter" ) {
      consumeKeyEvent(event);
      try {
        await this.#activateSelectedEntry(activePane);
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key === "F3" ) {
      consumeKeyEvent(event);
      try {
        await this.#viewSelection();
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key === "F5" ) {
      consumeKeyEvent(event);
      try {
        await this.#copySelectionToOtherPane();
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key === "F7" ) {
      consumeKeyEvent(event);
      try {
        await this.#createDirectoryInActivePane();
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key.toLowerCase() === "c" && isCommandKey(event) ) {
      consumeKeyEvent(event);
      try {
        await this.#copySelectedPath();
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key.toLowerCase() === "r" && isCommandKey(event) ) {
      consumeKeyEvent(event);
      try {
        await this.#refreshPanes();
      } catch (error) {
        this.#notifyError(error);
      }
      return;
    }

    if ( event.key.toLowerCase() === "u" && isCommandKey(event) ) {
      consumeKeyEvent(event);
      try {
        if ( event.shiftKey ) await this.#uploadFolderIntoActivePane();
        else await this.#uploadIntoActivePane();
      } catch (error) {
        this.#notifyError(error);
      }
    }
  }

  #shouldHandleNavigationKey(event) {
    const target = event.target;
    if ( !(target instanceof HTMLElement) ) return true;
    if ( target.closest("input, textarea, select") ) return false;
    return true;
  }

  #moveSelection(side, delta) {
    const entries = this.session.panes[side].entries;
    if ( !entries.length ) return;
    const currentIndex = Math.max(0, this.#getSelectedIndex(side));
    // A step by a row that would leave the grid stays where it is, like in the last row of a list.
    const target = currentIndex + delta;
    const nextIndex = Math.abs(delta) > 1 && (target < 0 || target > entries.length - 1) ? currentIndex : Math.min(entries.length - 1, Math.max(0, target));
    this.session.panes[side].selectedPath = entries[nextIndex].path;
  }

  #selectAbsoluteIndex(side, index) {
    const entries = this.session.panes[side].entries;
    if ( !entries.length ) return;
    const safeIndex = Math.min(entries.length - 1, Math.max(0, index));
    this.session.panes[side].selectedPath = entries[safeIndex].path;
  }

  #switchPane() {
    this.session.activePane = this.#getOtherPaneKey();
  }

  // Updates the rendered rows in place. A full render would reset the scroll position of long lists.
  #applySelectionChange() {
    this.#syncSelectionDisplay({scroll: true});
    this.#queueStateSave();
  }

  #syncSelectionDisplay({scroll = false} = {}) {
    const root = this.element;
    if ( !root ) return;

    const activePane = this.#getActivePaneKey();

    for ( const pane of root.querySelectorAll(".sfc-pane") ) pane.classList.toggle("is-active", pane.dataset.pane === activePane);

    for ( const side of ["left", "right"] ) {
      const selectedPath = this.session.panes[side].selectedPath;
      for ( const row of root.querySelectorAll(`.sfc-pane[data-pane='${side}'] .sfc-entry`) ) {
        const selected = row.dataset.path === selectedPath;
        row.classList.toggle("is-selected", selected);
        if ( selected && scroll && side === activePane ) row.scrollIntoView?.({block: "nearest"});
      }
    }

    const status = this.#statusText();
    const statusLine = root.querySelector(".sfc-status-line");
    if ( statusLine ) {
      statusLine.textContent = status;
      statusLine.setAttribute("title", status);
    }
    this.#focusAppElement();
  }

  // The keys only reach the commander while focus is inside it, so it takes the focus after every change.
  #focusAppElement() {
    const app = this.element?.querySelector(".sfc-app");
    if ( !app ) return;
    window.setTimeout(() => app.focus?.({preventScroll: true}), 0);
  }

  async #activateSelectedEntry(side) {
    const selected = this.#getSelectedEntry(side);
    if ( !selected ) return;

    if ( selected.type === "directory" ) {
      await this.#browsePane(side, selected.path, {keepSelection: false});
      this.render();
      return;
    }

    await this.#openFile(selected);
  }

  // Images and videos open in Foundry's image viewer (GMs can show them to players from there), audio plays in a
  // small dialog, everything else opens in a new browser tab.
  async #openFile(entry) {
    const url = toFetchUrl(entry.path);
    const kind = mediaKind(entry.name);
    const ImagePopout = foundry.applications?.apps?.ImagePopout;
    this.#count("fileOpened");

    if ( (kind === "image" || kind === "video") && ImagePopout ) {
      await new ImagePopout({src: url, window: {title: entry.name}}).render({force: true});
      return;
    }

    if ( kind === "audio" ) {
      if ( this.isSample ) return sampleBlocked();
      this.#playAudio(entry, url);
      return;
    }

    if ( this.isSample ) return sampleBlocked();
    window.open(url, "_blank", "noopener");
  }

  #playAudio(entry, url) {
    // Only one preview plays at a time.
    void this.#audioPreview?.close();
    void foundry.applications.api.DialogV2.prompt({
      window: {title: entry.name, icon: "fa-solid fa-music"},
      classes: ["sfc-audio-preview"],
      content: audioContent(url, true),
      ok: {label: localize("SFC.Dialog.Audio.Close"), icon: "fa-solid fa-xmark"},
      render: (_event, dialog) => {
        this.#audioPreview = dialog;
      },
      close: (_event, dialog) => {
        if ( this.#audioPreview === dialog ) this.#audioPreview = null;
      }
    });
  }

  async #copySelectedPath() {
    const selection = this.#getSelectedEntry(this.#getActivePaneKey());
    if ( !selection || selection.isParent ) throw new Error(localize("SFC.Notification.NoSelection"));

    // The listed path is what Foundry's FilePicker writes into image and sound fields: relative for User Data
    // and Public, the full URL for S3 and The Forge.
    await copyTextToClipboard(selection.path);
    this.#count("pathCopied");
    ui.notifications?.info(localize("SFC.Notification.PathCopied", {path: selection.path}));
  }

  #ensureUploadPermission() {
    if ( this.isSample ) {
      sampleBlocked();
      return false;
    }
    if ( canUploadFiles() ) return true;
    ui.notifications?.warn(localize("SFC.Error.NoUploadPermission"));
    return false;
  }

  async #viewSelection() {
    const side = this.#getActivePaneKey();
    const selection = this.#getSelectedEntry(side);
    if ( !selection ) throw new Error(localize("SFC.Notification.NoSelection"));
    await this.#activateSelectedEntry(side);
  }

  async #refreshPanes() {
    await this.#browsePane("left", this.session.panes.left.path, {keepSelection: true});
    await this.#browsePane("right", this.session.panes.right.path, {keepSelection: true});
    this.render();
  }

  async #copySelectionToOtherPane() {
    if ( !this.#ensureUploadPermission() ) return;
    const sourceSide = this.#getActivePaneKey();
    const targetSide = this.#getOtherPaneKey();
    const sourcePane = this.session.panes[sourceSide];
    const targetPane = this.session.panes[targetSide];
    const selection = this.#getSelectedEntry(sourceSide);

    if ( !selection ) throw new Error(localize("SFC.Notification.NoSelection"));
    if ( selection.isParent ) throw new Error(localize("SFC.Notification.NoSelection"));
    if ( !this.#paneSupportsWrite(targetPane) ) throw new Error(localize("SFC.Error.NoWritableTarget"));
    if ( sourcePane.source === targetPane.source && sourcePane.bucket === targetPane.bucket && sourcePane.path === targetPane.path ) {
      throw new Error(localize("SFC.Error.SameTarget"));
    }

    ui.notifications?.info(localize("SFC.Notification.CopyStarted", {name: selection.label}));
    const run = createTransferRun(selection.type === "directory");
    await this.#copyEntry(selection, sourcePane, targetPane, targetPane.path, run);
    if ( run.copied || !run.failed ) countFeature(MODULE_ID, "entryCopied");
    await this.#browsePane(targetSide, targetPane.path, {keepSelection: true});
    if ( run.failed ) {
      ui.notifications?.warn(localize("SFC.Notification.CopyFailed", {name: selection.label, count: run.failed}));
    } else {
      const finishedKey = run.cancelled ? "SFC.Notification.CopyCancelled" : "SFC.Notification.CopyFinished";
      ui.notifications?.info(localize(finishedKey, {name: selection.label}));
    }
    this.#notifySkipped(run);
    this.render();
  }

  async #copyEntry(entry, sourcePane, targetPane, targetDirectory, run) {
    if ( run.cancelled ) return;

    if ( entry.type === "directory" ) {
      const nextDirectory = joinPath(targetDirectory, entry.name);
      // On The Forge the upload creates missing folders itself, so a failed createDirectory must not stop the copy.
      await this.#ensureDirectory(targetPane, nextDirectory, {ignoreErrors: targetPane.source === FORGE_SOURCE});

      const listing = await this.#browseRaw(sourcePane.source, toStoragePath(sourcePane.source, entry.path), sourcePane.bucket);
      const entries = this.#mapEntries(entry.path, listing).filter(child => !child.isParent);
      for ( const child of entries ) {
        await this.#copyEntry(child, sourcePane, targetPane, nextDirectory, run);
        if ( run.cancelled ) return;
      }
      return;
    }

    if ( !(await this.#confirmWrite(run, targetPane, targetDirectory, entry.name)) ) return;
    if ( await this.#copyFile(entry, targetPane, targetDirectory) ) run.copied += 1;
    else run.failed += 1;
  }

  // Resolves to true when the file may be written: no file of that name exists yet, or the user chose to overwrite it.
  async #confirmWrite(run, pane, directory, name) {
    const existing = await this.#existingFileNames(run, pane, directory);
    if ( !existing.has(fileNameKey(name)) ) return true;

    const decision = run.mode === "ask"
      ? applyOverwriteAnswer(run, await askOverwrite(name, directory, run.multiple))
      : run.mode;
    if ( decision === "skip" ) run.skipped += 1;
    return decision === "overwrite";
  }

  // Browses each target folder once per run. A folder that does not exist yet holds nothing to overwrite.
  async #existingFileNames(run, pane, directory) {
    const target = normalizePath(toStoragePath(pane.source, directory));
    if ( run.existing.has(target) ) return run.existing.get(target);

    let names;
    try {
      names = listingFileNames(await this.#browseRaw(pane.source, target, pane.bucket));
    } catch (_error) {
      names = new Set();
    }
    run.existing.set(target, names);
    return names;
  }

  #notifySkipped(run) {
    if ( run.skipped ) ui.notifications?.info(localize("SFC.Notification.SkippedExisting", {count: run.skipped}));
  }

  // Resolves to false when the server did not store the file.
  async #copyFile(entry, targetPane, targetDirectory) {
    const response = await fetch(toFetchUrl(entry.path));
    if ( !response.ok ) throw new Error(localize("SFC.Error.FetchFailed"));

    const blob = await response.blob();
    const file = new File([blob], entry.name, {
      type: blob.type || undefined,
      lastModified: Date.now()
    });

    const body = {};
    if ( targetPane.source === "s3" && targetPane.bucket ) body.bucket = targetPane.bucket;
    return uploadSucceeded(await getFilePickerClass().upload(targetPane.source, targetDirectory, file, body, {notify: false}));
  }

  async #ensureDirectory(pane, path, {ignoreErrors = false} = {}) {
    if ( !this.#paneSupportsWrite(pane) ) throw new Error(localize("SFC.Error.NoWritableTarget"));

    const options = {};
    if ( pane.source === "s3" && pane.bucket ) options.bucket = pane.bucket;

    try {
      await getFilePickerClass().createDirectory(pane.source, path, options);
    } catch (error) {
      if ( /already exists/i.test(error.message ?? "") ) return;
      if ( ignoreErrors ) {
        console.warn(`${MODULE_ID} | could not create directory '${path}'`, error);
        return;
      }
      throw error;
    }
  }

  async #createDirectoryInActivePane() {
    if ( !this.#ensureUploadPermission() ) return;
    const side = this.#getActivePaneKey();
    const pane = this.session.panes[side];
    if ( !this.#paneSupportsWrite(pane) ) throw new Error(localize("SFC.Notification.CopyUnsupported"));

    const directoryName = await foundry.applications.api.DialogV2.prompt({
      window: {title: localize("SFC.Dialog.NewFolder.Title"), icon: "fa-solid fa-folder-plus"},
      content: newFolderContent(),
      ok: {
        label: localize("SFC.Dialog.NewFolder.Confirm"),
        callback: (_event, button) => button.form.elements.dirname.value.trim()
      },
      rejectClose: false
    });

    if ( !directoryName ) return;

    const path = joinPath(pane.path, directoryName);
    await this.#ensureDirectory(pane, path);
    countFeature(MODULE_ID, "folderCreated");
    await this.#browsePane(side, pane.path, {keepSelection: true});
    ui.notifications?.info(localize("SFC.Notification.DirectoryCreated", {name: directoryName}));
    this.render();
  }

  async #uploadIntoActivePane() {
    if ( !this.#ensureUploadPermission() ) return;
    const side = this.#getActivePaneKey();
    if ( !this.#paneSupportsWrite(this.session.panes[side]) ) throw new Error(localize("SFC.Notification.CopyUnsupported"));

    const files = await chooseFiles();
    if ( !files.length ) {
      ui.notifications?.info(localize("SFC.Notification.Cancelled"));
      return;
    }
    await this.#uploadPlan(side, planFromFiles(files));
  }

  async #uploadFolderIntoActivePane() {
    if ( !this.#ensureUploadPermission() ) return;
    const side = this.#getActivePaneKey();
    if ( !this.#paneSupportsWrite(this.session.panes[side]) ) throw new Error(localize("SFC.Notification.CopyUnsupported"));

    const files = await chooseFiles({directory: true});
    if ( !files.length ) {
      ui.notifications?.info(localize("SFC.Notification.Cancelled"));
      return;
    }
    await this.#uploadPlan(side, planFromFiles(files), {folder: true});
  }

  // Uploads files, creating the folders they sit in below the pane's path first. Shows the progress bar, converts
  // images to WebP when the option is on, asks before it overwrites and reports what the server refused.
  async #uploadPlan(side, plan, {folder = false} = {}) {
    const pane = this.session.panes[side];
    if ( !plan.files.length && !plan.dirs.length ) {
      ui.notifications?.info(localize("SFC.Notification.Cancelled"));
      return;
    }
    if ( this.#progress ) {
      ui.notifications?.warn(localize("SFC.Upload.Busy"));
      return;
    }

    const body = {};
    if ( pane.source === "s3" && pane.bucket ) body.bucket = pane.bucket;
    const convert = webpEnabled();
    const quality = webpQuality();
    const run = createTransferRun(plan.files.length > 1);
    this.#progress = {done: 0, total: plan.files.length, name: "", run};
    let uploaded = 0;
    let converted = 0;
    try {
      this.#showProgress();
      // On The Forge the upload creates missing folders itself, so a failed createDirectory must not stop it.
      for ( const directory of plan.dirs ) {
        await this.#ensureDirectory(pane, joinPath(pane.path, directory), {ignoreErrors: pane.source === FORGE_SOURCE});
      }
      for ( const item of plan.files ) {
        if ( run.cancelled ) break;
        this.#progress.name = item.file.name;
        this.#showProgress();
        let file = item.file;
        if ( convert ) file = await convertToWebp(file, quality);
        const directory = joinPath(pane.path, item.dir);
        if ( (await this.#confirmWrite(run, pane, directory, file.name)) ) {
          if ( uploadSucceeded(await getFilePickerClass().upload(pane.source, directory, file, body, {notify: false})) ) {
            uploaded += 1;
            if ( file !== item.file ) converted += 1;
          } else run.failed += 1;
        }
        this.#progress.done += 1;
      }
    } finally {
      this.#progress = null;
      this.#showProgress();
    }
    if ( uploaded ) countFeature(MODULE_ID, "filesUploaded");
    if ( folder && (uploaded || plan.dirs.length) ) {
      countFeature(MODULE_ID, "folderUploaded");
      tipUsed(MODULE_ID, "folderUploaded");
    }
    if ( converted ) {
      countFeature(MODULE_ID, "webpOnUpload");
      tipUsed(MODULE_ID, "webpOnUpload");
    }

    await this.#browsePane(side, pane.path, {keepSelection: true});
    if ( uploaded || !run.failed ) {
      const finishedKey = run.cancelled ? "SFC.Notification.UploadCancelled" : "SFC.Notification.UploadFinished";
      ui.notifications?.info(localize(finishedKey, {count: uploaded}));
    }
    if ( run.failed ) ui.notifications?.warn(localize("SFC.Notification.UploadFailed", {count: run.failed}));
    this.#notifySkipped(run);
    this.render();
  }

  // The progress bar sits in the window while an upload runs and goes away when it ends. Shown again after every render.
  #showProgress() {
    const app = this.element?.querySelector?.(".sfc-app");
    if ( !app ) return;
    let bar = app.querySelector?.(".sfc-progress") ?? null;
    const progress = this.#progress;
    if ( !progress ) {
      bar?.remove?.();
      return;
    }
    if ( !bar && typeof app.insertAdjacentHTML === "function" ) {
      app.insertAdjacentHTML("beforeend", `<div class="sfc-progress" role="status">
        <span class="sfc-progress-text"></span>
        <progress class="sfc-progress-bar" max="1" value="0"></progress>
        <button type="button" class="sfc-progress-cancel"></button>
      </div>`);
      bar = app.querySelector(".sfc-progress");
      bar?.querySelector(".sfc-progress-cancel")?.addEventListener("click", () => {
        progress.run.cancelled = true;
        this.#showProgress();
      });
    }
    if ( !bar ) return;
    const text = progress.run.cancelled
      ? localize("SFC.Upload.Cancelling")
      : localize("SFC.Upload.Progress", {done: progress.done, total: progress.total, name: progress.name || "..."});
    const textElement = bar.querySelector(".sfc-progress-text");
    if ( textElement ) textElement.textContent = text;
    const meter = bar.querySelector(".sfc-progress-bar");
    if ( meter ) meter.value = progress.total ? progress.done / progress.total : 0;
    const cancel = bar.querySelector(".sfc-progress-cancel");
    if ( cancel ) {
      cancel.textContent = localize("SFC.Dialog.Overwrite.Cancel");
      cancel.disabled = progress.run.cancelled;
    }
  }

  async #onViewToggle(event) {
    event.preventDefault();
    const side = event.currentTarget.dataset.pane;
    const pane = this.session.panes[side];
    if ( !pane ) return;
    pane.view = pane.view === "grid" ? "list" : "grid";
    if ( pane.view === "grid" ) this.#count("gridView");
    this.session.activePane = side;
    await this.#saveState();
    this.render();
  }

  // The number of thumbnails in one row of a grid, read from the rendered rows.
  #gridColumns(side) {
    const rows = Array.from(this.element?.querySelectorAll?.(`.sfc-pane[data-pane='${side}'] .sfc-entry`) ?? []);
    if ( !rows.length ) return 1;
    const top = rows[0].offsetTop;
    const count = rows.findIndex(row => row.offsetTop !== top);
    return Math.max(1, count < 0 ? rows.length : count);
  }

  // Thumbnails load when they come into view: a folder of hundreds of images fetches only what is on screen.
  #observeThumbnails() {
    this.#thumbObserver?.disconnect?.();
    this.#thumbObserver = null;
    const thumbs = Array.from(this.element?.querySelectorAll?.(".sfc-thumb [data-src]") ?? []);
    if ( !thumbs.length ) return;
    const load = element => {
      element.setAttribute("src", element.dataset.src);
      delete element.dataset.src;
    };
    if ( typeof IntersectionObserver !== "function" ) return thumbs.forEach(load);
    this.#thumbObserver = new IntersectionObserver(items => {
      for ( const item of items ) {
        if ( !item.isIntersecting ) continue;
        this.#thumbObserver?.unobserve(item.target);
        if ( item.target.dataset.src ) load(item.target);
      }
    }, {root: null, rootMargin: "200px"});
    for ( const element of thumbs ) this.#thumbObserver.observe(element);
  }

  #onPaneDragOver(event) {
    if ( !hasFiles(event.dataTransfer) ) return;
    event.preventDefault();
    if ( event.dataTransfer ) event.dataTransfer.dropEffect = "copy";
    event.currentTarget.classList?.add("is-dropping");
  }

  #onPaneDragLeave(event) {
    const pane = event.currentTarget;
    // Moving over a child fires dragleave on the pane too: only leaving the pane counts.
    if ( event.relatedTarget && pane.contains?.(event.relatedTarget) ) return;
    pane.classList?.remove("is-dropping");
  }

  // Files and whole folders from the operating system land in the pane they are dropped on.
  async #onPaneDrop(event) {
    if ( !hasFiles(event.dataTransfer) ) return;
    event.preventDefault();
    event.stopPropagation();
    const pane = event.currentTarget;
    pane.classList?.remove("is-dropping");
    const side = pane.dataset.pane;
    if ( side !== "left" && side !== "right" ) return;
    this.session.activePane = side;

    try {
      if ( !this.#ensureUploadPermission() ) return;
      if ( !this.#paneSupportsWrite(this.session.panes[side]) ) throw new Error(localize("SFC.Notification.CopyUnsupported"));
      // planFromDrop reads the dropped items before its first await, the browser empties them afterwards.
      const plan = await planFromDrop(event.dataTransfer);
      await this.#uploadPlan(side, plan, {folder: plan.dirs.length > 0});
    } catch (error) {
      this.#notifyError(error);
    }
  }

  #notifyError(error) {
    console.error(`${MODULE_ID} | operation failed`, error);
    ui.notifications?.error(localize("SFC.Notification.Error", {message: error.message ?? String(error)}));
  }
}

function localize(key, data) {
  // Only an explicitly chosen module language overrides game.i18n. "Follow Foundry" leaves every string to
  // Foundry, which already merges the module's lang file, its English fallback and community translations.
  const preferredLanguage = getPreferredLanguage();
  const override = SUPPORTED_UI_LANGUAGES.includes(preferredLanguage)
    ? MODULE_TRANSLATION_CACHE.get(getModuleLanguage(preferredLanguage))?.[key]
    : undefined;
  if ( override ) return interpolateTemplate(override, data);
  return game.i18n.format(key, data ?? {});
}

function interpolateTemplate(template, data = {}) {
  return String(template ?? "").replace(/\{([^}]+)\}/g, (_match, field) => {
    const replacement = data[field];
    return replacement === undefined || replacement === null ? `{${field}}` : String(replacement);
  });
}

function getRegisteredSettingValue(settingKey, fallback) {
  try {
    const value = game.settings.get(MODULE_ID, settingKey);
    return value === undefined ? fallback : value;
  } catch (_error) {
    return fallback;
  }
}

function normalizeUiLanguage(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if ( !normalized ) return DEFAULT_UI_LANGUAGE;
  if ( SUPPORTED_UI_LANGUAGES.includes(normalized) ) return normalized;

  const baseLanguage = normalized.split(/[-_.]/)[0];
  return SUPPORTED_UI_LANGUAGES.includes(baseLanguage) ? baseLanguage : DEFAULT_UI_LANGUAGE;
}

function getPreferredLanguage() {
  return getRegisteredSettingValue(UI_LANGUAGE_SETTING, "default");
}

function getModuleLanguage(preferredLanguage = getPreferredLanguage()) {
  if ( SUPPORTED_UI_LANGUAGES.includes(preferredLanguage) ) return preferredLanguage;
  return normalizeUiLanguage(game.i18n?.lang);
}

async function loadModuleTranslations(language) {
  const normalized = normalizeUiLanguage(language);
  if ( MODULE_TRANSLATION_CACHE.has(normalized) ) return MODULE_TRANSLATION_CACHE.get(normalized);

  const response = await fetch(`modules/${MODULE_ID}/lang/${normalized}.json`);
  if ( !response.ok ) throw new Error(`Failed to load ${normalized} translations (${response.status})`);

  const translations = await response.json();
  MODULE_TRANSLATION_CACHE.set(normalized, translations);
  return translations;
}

async function ensureModuleTranslationsLoaded() {
  if ( !MODULE_TRANSLATION_LOAD ) {
    MODULE_TRANSLATION_LOAD = Promise.all(SUPPORTED_UI_LANGUAGES.map((language) => loadModuleTranslations(language)))
      .catch((error) => {
        console.warn(`${MODULE_ID} |`, error);
        return null;
      });
  }

  return MODULE_TRANSLATION_LOAD;
}

function refreshLocalizedUi() {
  // The frame keeps its title through a normal render, so it gets the new one explicitly.
  if ( fileCommanderApp?.rendered ) void fileCommanderApp.render({window: {title: localize("SFC.Title")}});

  ui.controls?.render?.({ reset: true })?.catch?.(() => {});
}

function storageLabel(source) {
  return game.i18n.localize(`SFC.Storage.${source}`) || source;
}

function storageChoices() {
  const choices = {
    data: storageLabel("data"),
    public: storageLabel("public"),
    s3: storageLabel("s3")
  };
  if ( !isUsingTheForge() ) return choices;
  return { [FORGE_SOURCE]: storageLabel(FORGE_SOURCE), ...choices };
}

function configuredDefaultSource(side, availableStorage) {
  const setting = side === "right" ? DEFAULT_RIGHT_SOURCE_SETTING : DEFAULT_LEFT_SOURCE_SETTING;
  const configured = game.settings.get(MODULE_ID, setting);
  if ( availableStorage.includes(configured) ) return forgeDefaultSource(configured, availableStorage);
  const fallback = forgeDefaultSource("data", availableStorage);
  if ( availableStorage.includes(fallback) ) return fallback;
  return availableStorage[0] ?? "data";
}

// On The Forge the Assets Library replaces "User Data" as the default storage.
function forgeDefaultSource(source, availableStorage) {
  if ( source !== "data" || !isUsingTheForge() ) return source;
  return availableStorage.includes(FORGE_SOURCE) ? FORGE_SOURCE : source;
}

function getForgeVTT() {
  // The Forge declares ForgeVTT as a script global, which is not necessarily a property of globalThis.
  return typeof ForgeVTT === "undefined" ? undefined : ForgeVTT;
}

function isUsingTheForge() {
  return getForgeVTT()?.usingTheForge === true;
}

function availableStorages() {
  const storages = Array.from(game.data.files?.storages ?? ["data"]);
  // game.data does not list The Forge's Assets Library source, so add it while running there.
  if ( isUsingTheForge() && !storages.includes(FORGE_SOURCE) ) storages.unshift(FORGE_SOURCE);
  return storages;
}

// The forgevtt source expects paths relative to the Assets Library root, but lists files as absolute URLs
// (`<ASSETS_LIBRARY_URL_PREFIX><user id>/<path>`). Turn such a URL back into its relative path; other sources keep it.
function toStoragePath(source, path) {
  const value = String(path ?? "");
  if ( source !== FORGE_SOURCE ) return value;

  const prefix = getForgeVTT()?.ASSETS_LIBRARY_URL_PREFIX;
  if ( !prefix || !value.startsWith(prefix) ) return value;
  return value.slice(prefix.length).split(/[?#]/)[0].split("/").slice(1).join("/");
}

function compareEntries(left, right) {
  return left.label.localeCompare(right.label, undefined, { sensitivity: "base", numeric: true });
}

function baseName(path) {
  let normalized = String(path ?? "");
  // Absolute URLs (S3, The Forge Assets Library) may carry a query or hash that is not part of the name.
  if ( ABSOLUTE_URL_PATTERN.test(normalized) ) normalized = normalized.split(/[?#]/)[0];
  normalized = normalized.replace(/\/+$/, "");
  const parts = normalized.split("/");
  return parts[parts.length - 1] ?? "";
}

function parentPath(path) {
  const normalized = normalizePath(path);
  if ( !normalized ) return "";
  const parts = normalized.split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
}

function joinPath(base, name) {
  return [normalizePath(base), normalizePath(name)].filter(Boolean).join("/");
}

function normalizePath(path) {
  return String(path ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(segment => segment && segment !== ".")
    .join("/");
}

function decodeName(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function fileExtension(name) {
  const index = name.lastIndexOf(".");
  if ( index <= 0 || index === name.length - 1 ) return "";
  return name.slice(index + 1).toLowerCase();
}

function toFetchUrl(path) {
  if ( ABSOLUTE_URL_PATTERN.test(path) ) return path;
  return foundry.utils.getRoute(path);
}

// Same lookup order as Foundry's FilePicker, so "webm" counts as video.
function mediaKind(name) {
  const extension = fileExtension(String(name ?? ""));
  if ( !extension ) return "";
  if ( Object.hasOwn(CONST.IMAGE_FILE_EXTENSIONS ?? {}, extension) ) return "image";
  if ( Object.hasOwn(CONST.VIDEO_FILE_EXTENSIONS ?? {}, extension) ) return "video";
  if ( Object.hasOwn(CONST.AUDIO_FILE_EXTENSIONS ?? {}, extension) ) return "audio";
  return "";
}

async function copyTextToClipboard(text) {
  if ( typeof game.clipboard?.copyPlainText === "function" ) return game.clipboard.copyPlainText(text);
  return navigator.clipboard.writeText(text);
}

// Foundry's keybindings listen on window and would act on the canvas behind the commander: the arrow keys pan
// or move tokens, Backspace deletes the controlled placeables, Tab cycles the view, Ctrl+C copies placeables.
function consumeKeyEvent(event) {
  event.preventDefault();
  event.stopPropagation();
}

// State of one copy or upload: the overwrite choice for the remaining files ("ask", "overwrite", "skip"),
// whether the user cancelled, how many files were skipped, and the cached names per target folder.
function createTransferRun(multiple) {
  return {
    multiple,
    mode: "ask",
    cancelled: false,
    skipped: 0,
    copied: 0,
    failed: 0,
    existing: new Map()
  };
}

// Names compare case-insensitively: on Windows "Map.png" would overwrite "map.png".
function fileNameKey(name) {
  return String(name ?? "").toLowerCase();
}

function listingFileNames(listing) {
  return new Set(Array.from(listing?.files ?? []).map(path => fileNameKey(decodeName(baseName(path)))));
}

// Turns the dialog answer into "overwrite", "skip" or "cancel" and remembers an "apply to all" choice for the run.
function applyOverwriteAnswer(run, answer) {
  const action = answer?.action;
  if ( action !== "overwrite" && action !== "skip" ) {
    run.cancelled = true;
    return "cancel";
  }
  if ( answer.all ) run.mode = action;
  return action;
}

// The question before a file is overwritten: the DialogV2 options, also used by the sample window.
function overwriteDialog(name, directory, multiple) {
  const escape = foundry.utils.escapeHTML;
  const message = localize("SFC.Dialog.Overwrite.Content", {name, path: directory || "/"});
  const applyAll = multiple ? `
    <div class="form-group">
      <label for="sfc-overwrite-apply-all">${escape(localize("SFC.Dialog.Overwrite.ApplyAll"))}</label>
      <input type="checkbox" id="sfc-overwrite-apply-all" name="applyAll">
    </div>
  ` : "";
  const answer = action => (_event, button) => ({action, all: button.form?.elements.applyAll?.checked === true});

  // A single file has nothing to skip to, so it only offers overwrite or cancel.
  const buttons = [
    {action: "overwrite", label: localize("SFC.Dialog.Overwrite.Overwrite"), icon: "fa-solid fa-floppy-disk", callback: answer("overwrite")},
    multiple ? {action: "skip", label: localize("SFC.Dialog.Overwrite.Skip"), icon: "fa-solid fa-forward", callback: answer("skip"), default: true} : null,
    {action: "cancel", label: localize("SFC.Dialog.Overwrite.Cancel"), icon: "fa-solid fa-xmark", default: !multiple}
  ].filter(Boolean);

  return {
    window: {title: localize("SFC.Dialog.Overwrite.Title"), icon: "fa-solid fa-triangle-exclamation"},
    position: {width: 440},
    content: `<p>${escape(message)}</p>${applyAll}`,
    buttons,
    rejectClose: false
  };
}

function newFolderContent() {
  return `
        <div class="form-group">
          <label>${localize("SFC.Dialog.NewFolder.Label")}</label>
          <input type="text" name="dirname" autofocus>
        </div>
      `;
}

function audioContent(url, autoplay) {
  return `<audio controls ${autoplay ? "autoplay " : ""}src="${foundry.utils.escapeHTML(url)}"></audio>`;
}

async function askOverwrite(name, directory, multiple) {
  return foundry.applications.api.DialogV2.wait(overwriteDialog(name, directory, multiple));
}

async function chooseFiles({directory = false} = {}) {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    if ( directory ) input.webkitdirectory = true;
    let resolved = false;
    const finish = files => {
      if ( resolved ) return;
      resolved = true;
      window.removeEventListener("focus", onFocus, true);
      resolve(files);
    };
    const onFocus = () => {
      window.setTimeout(() => finish(Array.from(input.files ?? [])), 250);
    };

    input.addEventListener("change", () => finish(Array.from(input.files ?? [])), { once: true });
    window.addEventListener("focus", onFocus, true);
    input.click();
  });
}

// ---- Folder upload, WebP conversion and drops

function webpEnabled() {
  return getRegisteredSettingValue(WEBP_ON_UPLOAD_SETTING, false) === true;
}

function webpQuality() {
  const value = Number(getRegisteredSettingValue(WEBP_QUALITY_SETTING, DEFAULT_WEBP_QUALITY));
  return Number.isFinite(value) && value > 0 ? Math.min(1, Math.max(0.5, value)) : DEFAULT_WEBP_QUALITY;
}

// The setting changed (from the settings dialog): the open commander shows the new state.
function refreshWebpOption() {
  if ( fileCommanderApp?.rendered ) void fileCommanderApp.render();
}

function isJunkFileName(name) {
  return JUNK_FILE_NAMES.has(String(name ?? "").toLowerCase());
}

function webpCandidate(name) {
  return WEBP_SOURCE_EXTENSIONS.has(fileExtension(String(name ?? "")));
}

function webpFileName(name) {
  const text = String(name ?? "");
  const index = text.lastIndexOf(".");
  return `${index > 0 ? text.slice(0, index) : text}.webp`;
}

// An animated PNG has an acTL chunk before its image data. The canvas would keep only the first frame.
function isAnimatedPng(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if ( view.length < 12 || view[1] !== 0x50 || view[2] !== 0x4E || view[3] !== 0x47 ) return false;
  const name = offset => String.fromCharCode(view[offset], view[offset + 1], view[offset + 2], view[offset + 3]);
  let offset = 8;
  while ( offset + 8 <= view.length ) {
    const length = ((view[offset] << 24) | (view[offset + 1] << 16) | (view[offset + 2] << 8) | view[offset + 3]) >>> 0;
    const type = name(offset + 4);
    if ( type === "acTL" ) return true;
    if ( type === "IDAT" || type === "IEND" ) return false;
    offset += 12 + length;
  }
  return false;
}

// Resolves to the original file when it should stay as it is (other types, animated PNG, no WebP support in the
// browser, any failure), else to a new file with the ending .webp.
async function convertToWebp(file, quality = DEFAULT_WEBP_QUALITY) {
  if ( !webpCandidate(file?.name) ) return file;
  try {
    if ( fileExtension(file.name) === "png" && isAnimatedPng(new Uint8Array(await file.arrayBuffer())) ) return file;
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", quality));
    canvas.width = canvas.height = 0;
    if ( !blob || blob.type !== "image/webp" ) return file;
    return new File([blob], webpFileName(file.name), {type: "image/webp", lastModified: file.lastModified});
  } catch ( error ) {
    console.warn(`${MODULE_ID} | could not convert '${file?.name}' to WebP`, error);
    return file;
  }
}

// All folders of a plan, each with its parents, shortest first, so that createDirectory always finds its parent.
function expandDirectories(paths) {
  const all = new Set();
  for ( const path of paths ) {
    const parts = normalizePath(path).split("/").filter(Boolean);
    for ( let index = 1; index <= parts.length; index++ ) all.add(parts.slice(0, index).join("/"));
  }
  return Array.from(all).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

// What to upload: files with the folder they sit in (relative to the target), and the folders to create.
function buildPlan(files, directories = []) {
  const kept = files.filter(item => !isJunkFileName(item.file?.name));
  return {files: kept, dirs: expandDirectories([...directories, ...kept.map(item => item.dir)])};
}

// Files of a file chooser: a folder choice names every file's path from the chosen folder on (webkitRelativePath).
function planFromFiles(files) {
  return buildPlan(Array.from(files ?? []).map(file => {
    const relative = normalizePath(file.webkitRelativePath ?? "");
    return {file, dir: relative ? parentPath(relative) : ""};
  }));
}

function hasFiles(dataTransfer) {
  return Array.from(dataTransfer?.types ?? []).includes("Files");
}

async function readDirectoryEntries(entry) {
  const reader = entry.createReader();
  const all = [];
  // readEntries hands out its entries in batches, until it returns an empty one.
  for ( ;; ) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if ( !batch.length ) return all;
    all.push(...batch);
  }
}

async function walkEntry(entry, directory, found) {
  if ( entry.isFile ) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    found.files.push({file, dir: directory});
    return;
  }
  if ( !entry.isDirectory ) return;
  const next = joinPath(directory, entry.name);
  found.dirs.push(next);
  for ( const child of await readDirectoryEntries(entry) ) await walkEntry(child, next, found);
}

// A drop from the operating system: files go in directly, a folder keeps its name and its subfolders.
async function planFromDrop(dataTransfer) {
  const items = Array.from(dataTransfer?.items ?? []).filter(item => item.kind === "file");
  const entries = items.map(item => item.webkitGetAsEntry?.() ?? null);
  if ( !entries.length || entries.some(entry => !entry) ) return planFromFiles(Array.from(dataTransfer?.files ?? []));
  const found = {files: [], dirs: []};
  for ( const entry of entries ) await walkEntry(entry, "", found);
  return buildPlan(found.files, found.dirs);
}

// What a grid cell shows: the picture or the first frame of the video, loaded when it scrolls into view, else an icon.
function thumbnailInfo(entry) {
  if ( entry.type === "directory" ) return {isImage: false, isVideo: false, icon: entry.isParent ? "fa-turn-up" : "fa-folder"};
  const kind = mediaKind(entry.name);
  if ( kind === "image" ) return {isImage: true, isVideo: false, thumbUrl: toFetchUrl(entry.path)};
  if ( kind === "video" ) return {isImage: false, isVideo: true, thumbUrl: `${toFetchUrl(entry.path)}#t=0.1`};
  return {isImage: false, isVideo: false, icon: kind === "audio" ? "fa-file-audio" : "fa-file"};
}

// Whether the current user finds settings of this module in the settings dialog.
function hasOwnSettings() {
  if ( game.user?.isGM ) return true;
  return Array.from(game.settings.settings.values()).some(setting => (setting.namespace === MODULE_ID) && setting.config && (setting.scope !== "world"));
}

// Opens Foundry's settings on the tab of this module.
async function openModuleSettings() {
  const sheet = game.settings.sheet;
  await sheet.render({force: true});
  try {
    sheet.changeTab(MODULE_ID, "categories");
  } catch ( error ) {
    console.warn(`${MODULE_ID} | The settings have no tab for this module`, error);
  }
  sheet.bringToFront?.();
}

// Self-test: the file picker, every storage the commander offers, the window template, the texts and the clipboard.
// Meant to be run after every Foundry update; the GM also gets a notice once when a newer Foundry is installed.
async function checkIntegrations() {
  const problems = [];
  let checks = 0;
  const check = (ok, key, data) => {
    checks++;
    if ( !ok ) problems.push(localize(`SFC.SelfTest.${key}`, data));
  };

  const picker = getFilePickerClass();
  check(typeof picker?.browse === "function", "FilePicker");

  // S3 needs a bucket, so it is only checked through the file picker itself.
  const failed = [];
  for ( const source of availableStorages().filter(storage => storage !== "s3") ) {
    try {
      const result = await picker.browse(source, "");
      if ( !Array.isArray(result?.dirs) ) failed.push(storageLabel(source));
    } catch ( error ) {
      failed.push(storageLabel(source));
      console.warn(`${MODULE_ID} | Self-test could not browse ${source}`, error);
    }
  }
  check(!failed.length, "Browse", {storages: failed.join(", ")});

  let template = false;
  try {
    template = (await fetch(`modules/${MODULE_ID}/templates/file-commander.html`, {method: "HEAD"})).ok;
  } catch ( error ) {
    console.warn(`${MODULE_ID} | Self-test could not load the window template`, error);
  }
  check(template, "Template");
  check(game.i18n.has("SFC.Title"), "Texts");
  check((typeof game.clipboard?.copyPlainText === "function") || (typeof navigator.clipboard?.writeText === "function"), "Clipboard");
  return {problems, checks};
}

// File Commander's part of the debug file of Sephral's modules: the storages, what this user may do with files, the
// clipboard (writing needs a secure context) and whether the window is open.
function describeDebugState() {
  return {details: {
    storages: availableStorages(),
    forge: isUsingTheForge(),
    user: {browse: canBrowseFiles(), upload: canUploadFiles()},
    roles: {browse: game.permissions?.FILES_BROWSE ?? null, upload: game.permissions?.FILES_UPLOAD ?? null},
    clipboard: {
      foundry: typeof game.clipboard?.copyPlainText === "function",
      browser: typeof globalThis.navigator?.clipboard?.writeText === "function",
      secureContext: Boolean(globalThis.isSecureContext)
    },
    windowOpen: Boolean(fileCommanderApp?.rendered)
  }};
}

// Runs the self-test and reports the result as a notification and a whispered chat message.
async function runSelfTest({report = true} = {}) {
  countFeature(MODULE_ID, "selfTestRun");
  await ensureModuleTranslationsLoaded();
  const {problems, checks} = await checkIntegrations();
  const versions = localize("SFC.SelfTest.Version", {current: game.version, tested: TESTED_VERSIONS.core});
  const summary = problems.length
    ? localize("SFC.SelfTest.Problems", {problems: problems.length, checks})
    : localize("SFC.SelfTest.Passed", {checks});

  if ( problems.length ) ui.notifications.warn(summary, {permanent: true});
  else ui.notifications.info(summary);

  if ( report ) {
    const escape = foundry.utils.escapeHTML;
    let content = `<h3>${escape(localize("SFC.SelfTest.Title"))}</h3><p>${escape(summary)}</p><p><small>${escape(versions)}</small></p>`;
    if ( problems.length ) content += `<ul>${problems.map(problem => `<li>${escape(problem)}</li>`).join("")}</ul>`;
    await ChatMessage.implementation.create({content, whisper: [game.user.id], speaker: {alias: game.modules.get(MODULE_ID)?.title}});
  }
  return {problems, checks};
}

// Tells the GM once when Foundry is newer than the version the module was verified against.
function noticeNewVersions() {
  if ( !game.user?.isGM || !foundry.utils.isNewerVersion(game.version, TESTED_VERSIONS.core) ) return;
  const signature = `core ${game.version}`;
  if ( game.settings.get(MODULE_ID, ACKNOWLEDGED_VERSIONS_SETTING) === signature ) return;
  void game.settings.set(MODULE_ID, ACKNOWLEDGED_VERSIONS_SETTING, signature);
  ui.notifications.info(localize("SFC.SelfTest.NewVersions", {versions: signature}), {permanent: true});
}

export const __test__ = {
  MODULE_ID,
  DEFAULT_SCENE_CONTROL,
  STATE_SETTING,
  RESTORE_STATE_SETTING,
  SHOW_SCENE_CONTROL_SETTING,
  UI_LANGUAGE_SETTING,
  DEFAULT_LEFT_SOURCE_SETTING,
  DEFAULT_RIGHT_SOURCE_SETTING,
  SUPPORTED_UI_LANGUAGES,
  FORGE_SOURCE,
  WRITABLE_SOURCES,
  HOTKEY_PRECEDENCE,
  STATE_SAVE_DELAY,
  MODULE_TRANSLATION_CACHE,
  getFoundryGeneration,
  canBrowseFiles,
  canUploadFiles,
  installSceneControlClickFallback,
  toggleFileCommanderFromSceneControl,
  openFileCommander,
  SFCOpenMenu,
  SFCSelfTestMenu,
  SFCFileCommanderApp,
  localize,
  isCommandKey,
  commandKeyLabel,
  uploadSucceeded,
  normalizeUiLanguage,
  getPreferredLanguage,
  getModuleLanguage,
  ensureModuleTranslationsLoaded,
  refreshLocalizedUi,
  storageLabel,
  storageChoices,
  configuredDefaultSource,
  isUsingTheForge,
  availableStorages,
  toStoragePath,
  compareEntries,
  baseName,
  parentPath,
  joinPath,
  normalizePath,
  decodeName,
  fileExtension,
  toFetchUrl,
  mediaKind,
  copyTextToClipboard,
  consumeKeyEvent,
  createTransferRun,
  fileNameKey,
  listingFileNames,
  applyOverwriteAnswer,
  askOverwrite,
  chooseFiles,
  webpEnabled,
  webpQuality,
  isJunkFileName,
  webpCandidate,
  webpFileName,
  isAnimatedPng,
  convertToWebp,
  expandDirectories,
  buildPlan,
  planFromFiles,
  planFromDrop,
  thumbnailInfo,
  hasOwnSettings,
  openModuleSettings,
  runSelfTest,
  noticeNewVersions,
  describeDebugState,
  TESTED_VERSIONS
};
