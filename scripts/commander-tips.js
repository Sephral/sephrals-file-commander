// The "Did you know?" tips of the commander window (library tips.mjs). Pure data: the keys are the usage features of the module.

/**
 * @param {{canUpload: () => boolean}} env   What decides whether a tip applies
 * @returns {object[]}
 */
export function commanderTips({canUpload}) {
  return [
    {key: "folderUploaded", text: "SFC.Tips.folderUpload", available: () => canUpload(), highlight: "[data-action='upload-folder']"},
    {key: "webpOnUpload", text: "SFC.Tips.webp", available: () => canUpload(), highlight: ".sfc-webp-option"},
    {key: "gridView", text: "SFC.Tips.grid", highlight: ".sfc-view-toggle"},
    {key: "pathCopied", text: "SFC.Tips.path", highlight: "[data-action='copy-path']"},
    {key: "keyCommand", text: "SFC.Tips.keys", highlight: ".sfc-function-bar"}
  ];
}
