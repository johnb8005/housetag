// A drawn living room with a stand-in player, 1280x720. Used by the landing page's playable
// demo and by scripts/screenshots.ts as a pretend camera. No camera, no real people.

export const SCENE = { width: 1280, height: 720 };

// Where the figure's joints are, in scene pixels, keyed by pose-model landmark number.
export const JOINTS = {
  0: [640, 250],
  7: [622, 248],
  8: [658, 248],
  11: [590, 320],
  12: [690, 320],
  13: [572, 398],
  14: [708, 398],
  15: [622, 362],
  16: [658, 362],
  23: [610, 470],
  24: [670, 470],
  25: [606, 570],
  26: [674, 570],
  27: [602, 660],
  28: [678, 660],
};
// The same joints in the shape the pose model reports them: 33 landmarks, 0..1, with visibility.
export const LANDMARKS = Array.from({ length: 33 }, (_, i) => {
  const p = JOINTS[i];
  return p
    ? { x: p[0] / SCENE.width, y: p[1] / SCENE.height, z: 0, visibility: 0.98 }
    : { x: 0.5, y: 0.5, z: 0, visibility: 0 };
});

// g: a 2D context on a 1280x720 canvas.
// top: colour of the figure's top. person: draw the figure at all. closeup: a colour to fill the
// whole picture with, as if the phone were held against a piece of clothing.
export function drawScene(g, { top = "#19a7a0", person = true, closeup = "", alpha = 1 } = {}) {
  const { width: W, height: H } = SCENE;
  if (closeup) {
    g.fillStyle = closeup;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(0,0,0,.06)";
    g.lineWidth = 3;
    for (let x = -H; x < W; x += 14) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + H, H);
      g.stroke();
    }
    return;
  }
  // room
  const wall = g.createLinearGradient(0, 0, 0, 470);
  wall.addColorStop(0, "#d9d3c7");
  wall.addColorStop(1, "#ece7dd");
  g.fillStyle = wall;
  g.fillRect(0, 0, W, 470);
  g.fillStyle = "#f4f2ed";
  g.fillRect(0, 470, W, 250);
  g.strokeStyle = "rgba(120,124,132,.35)";
  g.lineWidth = 2;
  for (let i = -6; i <= 6; i++) {
    g.beginPath();
    g.moveTo(640 + i * 90, 470);
    g.lineTo(640 + i * 330, 720);
    g.stroke();
  }
  for (const y of [500, 548, 622]) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  g.fillStyle = "#cfc8ba";
  g.fillRect(0, 462, W, 10);
  // window, doorway, lamp
  g.fillStyle = "#c9dde6";
  g.fillRect(130, 110, 250, 250);
  g.fillStyle = "#b9b2a4";
  g.fillRect(110, 96, 46, 290);
  g.fillRect(354, 96, 46, 290);
  g.fillStyle = "#8d7257";
  g.fillRect(918, 138, 196, 334);
  g.fillStyle = "#272b36";
  g.fillRect(934, 154, 164, 318);
  g.fillStyle = "#5d6168";
  g.fillRect(498, 0, 4, 70);
  g.beginPath();
  g.moveTo(500, 60);
  g.lineTo(470, 120);
  g.lineTo(530, 120);
  g.fill();
  // sofa and kitchen island
  g.fillStyle = "#b8ae9f";
  g.fillRect(40, 420, 440, 70);
  g.fillStyle = "#c9c0b2";
  g.fillRect(40, 480, 440, 110);
  g.fillStyle = "#a59b8c";
  g.fillRect(40, 580, 440, 26);
  g.fillStyle = "#e6dac6";
  g.fillRect(900, 540, 380, 180);
  g.fillStyle = "#fbfaf7";
  g.fillRect(884, 524, 396, 22);
  if (!person) return;

  // the stand-in player, holding a phone up
  const line = (points, width, color) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.lineCap = g.lineJoin = "round";
    g.beginPath();
    points.forEach((n, i) => (i ? g.lineTo(...JOINTS[n]) : g.moveTo(...JOINTS[n])));
    g.stroke();
  };
  g.fillStyle = "rgba(60,60,70,.18)";
  g.beginPath();
  g.ellipse(640, 668, 80, 14, 0, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = alpha;
  line([23, 25, 27], 36, "#56698a");
  line([24, 26, 28], 36, "#56698a");
  g.fillStyle = top;
  g.beginPath();
  g.roundRect(588, 296, 104, 190, 26);
  g.fill();
  line([11, 13, 15], 24, "#c98f6b");
  line([12, 14, 16], 24, "#c98f6b");
  g.fillStyle = "#16181c";
  g.beginPath();
  g.roundRect(606, 342, 68, 36, 6);
  g.fill();
  g.fillStyle = "#c98f6b";
  g.beginPath();
  g.arc(640, 250, 36, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#2a1b12";
  g.beginPath();
  g.arc(640, 244, 38, Math.PI * 1.05, Math.PI * 1.95);
  g.fill();
  g.beginPath();
  g.arc(640, 204, 15, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 1;
}
