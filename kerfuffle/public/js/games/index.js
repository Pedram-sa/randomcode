import zap from './zap.js';
import trivia from './trivia.js';
import sketchy from './sketchy.js';
import ballpark from './ballpark.js';
import likely from './likely.js';
import echo from './echo.js';
import spot from './spot.js';

export const GAME_LIST = [trivia, zap, sketchy, ballpark, likely, spot, echo];
export const GAMES = Object.fromEntries(GAME_LIST.map((g) => [g.id, g]));
