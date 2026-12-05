export function createWhiteboardController(canvas, { onAction, onClear }) {
  const ctx = canvas.getContext('2d');
  let tool = 'pen';
  let color = '#1e293b';
  let size = 3;
  let drawing = false;
  let startPt = null;
  let lastPt = null;
  let snapshot = null;

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(300, Math.floor(rect.width));
    const h = Math.max(360, Math.floor(rect.height));
    if (canvas.width === w && canvas.height === h) return;
    const prev = canvas.width > 0 && canvas.height > 0 ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null;
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    if (prev) {
      ctx.putImageData(prev, 0, 0);
    }
  }

  function getPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  }

  function drawAction(action) {
    const w = canvas.width;
    const h = canvas.height;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (action.kind === 'stroke') {
      ctx.strokeStyle = action.tool === 'eraser' ? '#ffffff' : action.color;
      ctx.lineWidth = action.tool === 'eraser' ? action.size * 3 : action.size;
      ctx.beginPath();
      ctx.moveTo(action.from.x * w, action.from.y * h);
      ctx.lineTo(action.to.x * w, action.to.y * h);
      ctx.stroke();
    } else if (action.kind === 'rect') {
      ctx.strokeStyle = action.color;
      ctx.lineWidth = action.size;
      const x = action.from.x * w;
      const y = action.from.y * h;
      ctx.strokeRect(x, y, action.to.x * w - x, action.to.y * h - y);
    } else if (action.kind === 'text') {
      ctx.fillStyle = action.color;
      ctx.font = `600 ${Math.max(14, action.size * 4)}px Inter, sans-serif`;
      ctx.fillText(action.text, action.at.x * w, action.at.y * h);
    }
    ctx.restore();
  }

  function clearLocal() {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  canvas.addEventListener('pointerdown', (e) => {
    const pt = getPoint(e);
    if (tool === 'text') {
      const text = window.prompt('Enter text to place on the whiteboard:');
      if (text && text.trim()) {
        const action = { kind: 'text', at: pt, text: text.trim(), color, size };
        drawAction(action);
        onAction(action);
      }
      return;
    }

    drawing = true;
    startPt = pt;
    lastPt = pt;
    if (tool === 'rect') {
      snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const pt = getPoint(e);

    if (tool === 'pen' || tool === 'eraser') {
      const action = { kind: 'stroke', tool, from: lastPt, to: pt, color, size };
      drawAction(action);
      onAction(action);
      lastPt = pt;
    } else if (tool === 'rect' && snapshot) {
      ctx.putImageData(snapshot, 0, 0);
      drawAction({ kind: 'rect', from: startPt, to: pt, color, size });
    }
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!drawing) return;
    drawing = false;
    const pt = getPoint(e);
    if (tool === 'rect') {
      if (snapshot) ctx.putImageData(snapshot, 0, 0);
      const action = { kind: 'rect', from: startPt, to: pt, color, size };
      drawAction(action);
      onAction(action);
      snapshot = null;
    }
  });

  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  return {
    setTool: (nextTool) => {
      tool = nextTool;
    },
    setColor: (nextColor) => {
      color = nextColor;
    },
    setSize: (nextSize) => {
      size = Number(nextSize) || 3;
    },
    applyRemoteAction: drawAction,
    clearLocal,
    clearAll: () => {
      clearLocal();
      onClear();
    },
    resize: resizeCanvas,
  };
}
