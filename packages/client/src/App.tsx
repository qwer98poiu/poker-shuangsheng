import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGameStore } from './store/gameStore.js';
import SetupPanel from './components/game/SetupPanel.js';
import GameTable from './components/game/GameTable.js';
import WindowSizeWarning from './components/WindowSizeWarning.js';
import {
  LAYOUT_CANVAS, chooseLayout, layoutScale, useCanvasPan, useViewportSize,
  type CanvasLayout,
} from './components/canvasViewport.js';

/** resize 停止后多久重算朝向：拖动窗口时避免连续重排 */
const LAYOUT_DEBOUNCE_MS = 120;

const App: React.FC = () => {
  const mode = useGameStore(s => s.mode);
  const startGame = useGameStore(s => s.startGame);
  const viewport = useViewportSize();
  const [layout, setLayout] = useState<CanvasLayout>(() =>
    chooseLayout(window.innerWidth, window.innerHeight, null));
  // 自动切换横/竖版：防抖 + chooseLayout 内部 5% 滞回，只在跨过临界点时重排
  useEffect(() => {
    const t = setTimeout(() => {
      setLayout(prev => chooseLayout(viewport.w, viewport.h, prev));
    }, LAYOUT_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [viewport.w, viewport.h]);
  const canvas = LAYOUT_CANVAS[layout];
  // 竖版只按窗口宽度缩放；横版宽高取小。
  const scale = layoutScale(layout, viewport.w, viewport.h);
  const viewportRef = useRef<HTMLDivElement>(null);
  // 设置页铺满窗口（不套画布缩放/平移）；进入牌局才挂画布交互
  useCanvasPan(viewportRef, mode !== 'setup');
  // 0.5× 封底后画布溢出：横向居中；竖版从顶部开始看（高度不够时向下滚动），
  // 横版维持整块居中（未溢出时 scroll 恒为 0）
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = layout === 'portrait' ? 0 : (el.scrollHeight - el.clientHeight) / 2;
  }, [scale, layout, mode]);

  return (
    <div className="app-shell">
      {/* 窗口小于所选画布时提示（fixed 视口级，不随画布缩放；仅设置阶段显示，开局后淡出） */}
      <WindowSizeWarning
        size={viewport}
        canvas={canvas}
        orientation={layout}
        visible={mode === 'setup'}
      />
      {mode === 'setup' ? (
        <div className="app-container setup-screen">
          <SetupPanel onStart={(aiConfig: boolean[], debug: boolean, autoGrabDealer: boolean) => startGame(aiConfig, debug, autoGrabDealer)} />
        </div>
      ) : (
        /* 固定画布（横版 1280×720 / 竖版 720×1280）整块等比缩放；
           0.5× 封底后溢出视口，可滚动/拖拽查看任意部分 */
        <div className="canvas-viewport" ref={viewportRef}>
          <div className="canvas-space" style={{ width: canvas.w * scale, height: canvas.h * scale }}>
            <div
              className={`game-frame layout-${layout}`}
              style={{ width: canvas.w, height: canvas.h, transform: `scale(${scale})` }}
            >
              <GameTable layout={layout} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
