import React, { useLayoutEffect, useRef } from 'react';
import { useGameStore } from './store/gameStore.js';
import SetupPanel from './components/game/SetupPanel.js';
import GameTable from './components/game/GameTable.js';
import WindowSizeWarning from './components/WindowSizeWarning.js';
import { CANVAS_W, CANVAS_H, computeCanvasScale, useCanvasPan, useViewportSize } from './components/canvasViewport.js';

const App: React.FC = () => {
  const mode = useGameStore(s => s.mode);
  const startGame = useGameStore(s => s.startGame);
  const viewport = useViewportSize();
  const scale = computeCanvasScale(viewport.w, viewport.h);
  const viewportRef = useRef<HTMLDivElement>(null);
  useCanvasPan(viewportRef);
  // 0.5× 封底后画布溢出：缩放/视口变化时把滚动位置居中（未溢出时 scroll 恒为 0）
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
  }, [scale]);

  return (
    <div className="app-shell">
      {/* 窗口 <1280×720 时提示（fixed 视口级，不随画布缩放；仅设置阶段显示，开局后淡出） */}
      <WindowSizeWarning size={viewport} visible={mode === 'setup'} />
      {/* 画布固定 1280×720，整块等比缩放；0.5× 封底后溢出视口，可滚动/拖拽查看任意部分 */}
      <div className="canvas-viewport" ref={viewportRef}>
        <div className="canvas-space" style={{ width: CANVAS_W * scale, height: CANVAS_H * scale }}>
          <div className="game-frame" style={{ transform: `scale(${scale})` }}>
            {mode === 'setup' ? (
              <div className="app-container">
                <SetupPanel onStart={(aiConfig: boolean[], debug: boolean, autoGrabDealer: boolean) => startGame(aiConfig, debug, autoGrabDealer)} />
              </div>
            ) : (
              <GameTable />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default App;
