import React from 'react';
import type { Card } from '@poker/engine';
import { rankLabel, suitLabel, isRed } from '@poker/engine';
import './CardFace.css';

interface CardFaceProps {
  card: Card;
  selected?: boolean;
  disabled?: boolean;
  highlighted?: boolean;
  /** 桌面灰显（甩牌失败被退回的牌）：整体去饱和降透明，非交互禁用。 */
  dimmed?: boolean;
  /** 手牌相邻同色花色的变体色（♣ 深绿 / ♦ 橙色，由手牌按显示序判定）。 */
  suitVariant?: boolean;
  onClick?: () => void;
  size?: 'small' | 'medium' | 'large';
  faceDown?: boolean;
}

const CardFace: React.FC<CardFaceProps> = ({
  card,
  selected = false,
  disabled = false,
  highlighted = false,
  dimmed = false,
  suitVariant = false,
  onClick,
  size = 'medium',
  faceDown = false,
}) => {
  if (faceDown) {
    return (
      <div className={`card card-back size-${size}`} data-card-id={card.id}>
        <div className="card-back-pattern">🂠</div>
      </div>
    );
  }

  const red = isRed(card);
  const rank = rankLabel(card.rank);
  const suit = suitLabel(card.suit);
  const isJoker = card.isJoker;

  return (
    <div
      className={[
        'card',
        `size-${size}`,
        red ? 'red' : 'black',
        suitVariant ? `variant-${card.suit}` : '',
        selected ? 'selected' : '',
        disabled ? 'disabled' : '',
        highlighted ? 'highlighted' : '',
        dimmed ? 'dimmed' : '',
        isJoker ? 'joker-card' : '',
        card.rank === 16 ? 'big-joker' : '',
      ].filter(Boolean).join(' ')}
      data-card-id={card.id}
      onClick={disabled ? undefined : onClick}
    >
      <div className="card-corner top-left">
        <span className="card-rank">{rank}</span>
        {!isJoker && <span className="card-suit">{suit}</span>}
      </div>
      <div className="card-center">
        {isJoker ? (
          <span className={`card-joker-icon ${red ? 'red' : 'black'}`}>
            {card.rank === 16 ? '🃏' : '🃏'}
          </span>
        ) : (
          <span className="card-suit-large">{suit}</span>
        )}
      </div>
      <div className="card-corner bottom-right">
        <span className="card-rank">{rank}</span>
        {!isJoker && <span className="card-suit">{suit}</span>}
      </div>
    </div>
  );
};

export default CardFace;
