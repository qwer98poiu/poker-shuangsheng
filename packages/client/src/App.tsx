import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useGameStore } from './store/gameStore.js';
import SetupPanel from './components/game/SetupPanel.js';
import GameTable from './components/game/GameTable.js';
import WindowSizeWarning from './components/WindowSizeWarning.js';
import {
  LAYOUT_CANVAS, chooseLayout, renderScale, useCanvasPan, useViewportSize,
  type CanvasLayout,
} from './components/canvasViewport.js';

/** resize 停止后多久重算朝向：拖动窗口时避免连续重排 */
const LAYOUT_DEBOUNCE_MS = 120;

const App: React.FC = () => {
  const mode = useGameStore(s => s.mode);
  const startGame = useGameStore(s => s.startGame);
  // 退出当前游戏回到设置界面时，用本局设置作为面板初值（AI 配置/调试/自动抢庄）
  const aiPlayers = useGameStore(s => s.aiPlayers);
  const debug = useGameStore(s => s.debug);
  const autoGrabDealer = useGameStore(s => s.autoGrabDealer);
  const viewport = useViewportSize();
  const [layout, setLayout] = useState<CanvasLayout>(() =>
    chooseLayout(window.innerWidth, window.innerHeight));
  // 自动切换横/竖版：防抖 + 无历史状态的判据（5% 带内按窗口形状）
  useEffect(() => {
    const t = setTimeout(() => {
      setLayout(chooseLayout(viewport.w, viewport.h));
    }, LAYOUT_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [viewport.w, viewport.h]);
  const canvas = LAYOUT_CANVAS[layout];
  // 窗口够大时整块放大；竖版放大要求整幅画布放得下（见 renderScale）。
  const scale = renderScale(layout, viewport.w, viewport.h);
  const viewportRef = useRef<HTMLDivElement>(null);
  // 设置页铺满窗口（不套画布缩放/平移）；进入牌局才挂画布交互
  useCanvasPan(viewportRef, mode !== 'setup');
  // 0.5× 封底后画布溢出：横向居中；竖版核心区（桌布 + 手牌）底部对齐，
  // 高度不够时从底部开始看（顶部信息带在上方、可滚出），横版维持整块居中
  // （未溢出时 scroll 恒为 0）
  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const maxTop = el.scrollHeight - el.clientHeight;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = layout === 'portrait' ? maxTop : maxTop / 2;
  }, [scale, layout, mode, viewport.w, viewport.h]);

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
          <SetupPanel
            initialAiConfig={aiPlayers}
            initialDebug={debug}
            initialAutoGrabDealer={autoGrabDealer}
            onStart={(aiConfig: boolean[], debugMode: boolean, autoGrab: boolean, seed: number | null) =>
              startGame(aiConfig, debugMode, autoGrab, seed)}
          />
        </div>
      ) : (
        /* 固定画布（横版 1080×720 / 竖版 720×786）整块等比缩放；
           0.5× 封底后溢出视口，可滚动/拖拽查看任意部分 */
        <div className="canvas-viewport" ref={viewportRef}>
          <div className="canvas-space" style={{ width: Math.round(canvas.w * scale), height: Math.round(canvas.h * scale) }}>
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
