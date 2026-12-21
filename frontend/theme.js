// 在首屏渲染前确定明暗主题，避免页面先亮后暗的闪烁。
// 偏好存于 localStorage：system（跟随系统，默认）/ light / dark。
(function () {
  var pref = "system";
  try {
    pref = localStorage.getItem("fg-theme") || "system";
  } catch (e) {}
  var dark =
    pref === "dark" ||
    (pref === "system" &&
      window.matchMedia &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  document.documentElement.setAttribute("data-pref", pref);
})();
