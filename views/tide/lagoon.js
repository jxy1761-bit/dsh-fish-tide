const tracks = {
  Drift: [
    5000,
    [
      [0.0, 0, 0, 0],
      [0.125, 0.9868, -0.9868, 0.0086],
      [0.13333, 1.0216, -1.1081, 0.0092],
      [0.25, 1.4, -3, 0.0175],
      [0.375, 1.0053, -3.9868, 0.014],
      [0.39167, 0.8784, -4, 0.0123],
      [0.5, 0, -4, 0],
      [0.625, -0.9868, -3.0132, -0.0172],
      [0.63333, -1.0216, -2.8919, -0.0175],
      [0.75, -1.4, -1, -0.0175],
      [0.875, -1.0053, -0.0132, -0.0106],
      [0.88333, -0.9459, 0, -0.0099],
      [1.0, 0, 0, 0],
    ],
  ],
  Delight: [
    3000,
    [
      [0.0, 0, 0, 0],
      [0.125, 0.9783, -2.9348, 0.0341],
      [0.13889, 1.0909, -3.2727, 0.0365],
      [0.25, 2, -6, 0.0524],
      [0.375, 1.0217, -4.0435, 0.0182],
      [0.38889, 0.9091, -3.8182, 0.0159],
      [0.5, 0, -2, 0],
      [0.625, -0.9783, -3.9565, -0.0171],
      [0.63889, -1.0909, -4.1818, -0.0206],
      [0.75, -2, -6, -0.0524],
      [0.875, -1.0217, -3.0652, -0.0353],
      [0.90278, -0.7955, -2.3864, -0.0278],
      [1.0, 0, 0, 0],
    ],
  ],
  Sigh: [
    6000,
    [
      [0.0, 0, 0, 0],
      [0.125, 0, 1, -0.0349],
      [0.25, 0, 2, -0.0524],
      [0.375, 0, 1, -0.0349],
      [0.5, 0, 0, 0],
      [0.75, 0, -2, 0.0175],
      [1.0, 0, 0, 0],
    ],
  ],
  Rest: [
    6000,
    [
      [0.0, 0, 0, 0],
      [0.125, 0, -0.5, 0.0052],
      [0.25, 0, -1.6, 0.0105],
      [0.375, 0, -2, 0.014],
      [0.5, 0, -1.6, 0.0105],
      [0.625, 0, -0.5, 0.0052],
      [0.75, 0, 0, 0],
      [1.0, 0, 0, 0],
    ],
  ],
  Hello: [
    1000,
    [
      [0.0, 0, 0, 0],
      [0.125, 0, 1.875, 0],
      [0.16667, -0.2857, 0.2857, -0.015],
      [0.25, -1, -4, -0.0524],
      [0.375, -1, -7.75, -0.0851],
      [0.41667, -0.7143, -7.7143, -0.0823],
      [0.5, 0, -7, -0.0698],
      [0.625, 0, -3.25, -0.0044],
      [0.66667, 0.2857, -2.1429, 0.01],
      [0.75, 1, 0, 0.0349],
      [0.875, 0.0625, -1.875, 0.0185],
      [0.91667, 0, -1.4286, 0.0125],
      [1.0, 0, 0, 0],
    ],
  ],
  Nod: [
    1000,
    [
      [0.0, 0, 0, 0],
      [0.16667, 0, 1, 0.0175],
      [0.33333, 0, 2, 0.0524],
      [0.5, 0, 1, 0.0349],
      [0.66667, 0, 0, 0],
      [0.83333, 0, -1, -0.0175],
      [1.0, 0, 0, 0],
    ],
  ],
};

const stage = document.getElementById("lagoon");
const button = stage.querySelector("button");
const face = button.querySelector(".portrait");
const label = button.querySelector("small");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const poses = [
  ["calm", "平静", "Drift", "挥挥手", 15],
  ["happy", "开心", "Delight", "比个心", 17],
  ["sad", "低落", "Sigh", "抱一下"],
  ["tense", "紧张", "Sigh", "拍拍肩"],
  ["tired", "犯困", "Rest", "揉揉眼", 12],
  ["sleep", "睡着了", "Rest", "轻轻拍", 13],
  ["thinking", "若有所思", "Drift", "眨眨眼", 16],
  ["concern", "有些牵挂", "Drift", "点点头"],
  ["worried", "有点发愁", "Sigh", "陪一会儿"],
  ["sigh", "心事重重", "Sigh", "拍拍肩"],
  ["anxious", "焦急", "Sigh", "轻轻拍"],
  ["overwhelmed", "慌张", "Sigh", "陪一会儿"],
  ["waking", "刚睡醒", "Rest", "揉揉眼"],
  ["pillow", "睡着了", "Rest", "轻轻拍"],
  ["yawn", "困极了", "Rest", "打哈欠"],
];
let current = 0,
  visible = false,
  animation,
  reset,
  caption = "";
function picture(index) {
  face.dataset.sheet = index >= 12 ? "daily" : index >= 6 ? "pressure" : "base";
  const slot = index % 6;
  face.style.backgroundPosition = (slot % 3) * 50 + "% " + Math.floor(slot / 3) * 100 + "%";
}
function play(name, once = false) {
  animation?.cancel();
  if (!visible || motion.matches || document.hidden || document.querySelector("dialog[open]")) return;
  const [duration, frames] = tracks[name];
  animation = face.animate(
    frames.map(([offset, x, y, r]) => ({
      offset,
      transform: "translate(" + x + "%," + y + "%) rotate(" + r + "rad)",
    })),
    { duration, iterations: once ? 1 : Infinity },
  );
}
function refresh() {
  clearTimeout(reset);
  stage.dataset.active = "yes";
  const [, word, clip] = poses[current];
  button.dataset.pose = poses[current][0];
  label.textContent = caption ? caption + " · " + word : word;
  button.setAttribute("aria-label", label.textContent + "，轻触互动");
  picture(current);
  play(clip);
}
button.onclick = () => {
  clearTimeout(reset);
  label.textContent = poses[current][3];
  picture(poses[current][4] ?? current);
  play(current >= 2 ? "Nod" : "Hello", true);
  reset = setTimeout(refresh, 1200);
};
window.updateLagoon = (portrait, name) => {
  current = Math.max(
    0,
    poses.findIndex((row) => row[0] === portrait?.pose),
  );
  caption = String(name || "").trim();
  refresh();
};
new IntersectionObserver((items) => {
  visible = items.at(-1).isIntersecting;
  refresh();
}).observe(stage);
new MutationObserver(refresh).observe(document.body, {
  subtree: true,
  attributes: true,
  attributeFilter: ["open"],
});
document.addEventListener("visibilitychange", refresh);
motion.addEventListener("change", refresh);
refresh();
