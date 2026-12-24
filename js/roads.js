// Real roads for the satellite mode. Runs are one-way: a grid, `run` metres of racing, then a run-out.
import { ROADS } from './roads-data.js';

const road = (id, name, en, blurb, o) => ({
  id, name, en, blurb, time: 'day', verge: 1.4, barrier: 'rail', gold: 40000, open: true, ...ROADS[id], ...o,
});
export const REAL = [
  road('northcoast', '台北北海岸', 'TAIWAN 2', '台 2 線石門到金山，貼著海岸走', { halfWidth: 6.4, lanes: 'four' }),
  road('yangming', '陽明山', 'TAIWAN 2A', '台 2 甲線山路，髮夾彎爬上小油坑', { halfWidth: 5.2, lanes: 'two' }),
  road('kenting', '墾丁龍磐', 'TAIWAN 26', '台 26 線，鵝鑾鼻往佳樂水的草原與海崖', { halfWidth: 5.6, lanes: 'two' }),
  road('us101', '舊金山灣區 101', 'US 101', '從舊金山機場旁一路衝到聖馬刁', { halfWidth: 8.4, lanes: 'freeway' }),
  road('i280', '舊金山灣區 280', 'INTERSTATE 280', '水晶泉水庫旁的丘陵高速公路', { halfWidth: 8.4, lanes: 'freeway' }),
  road('bigsur', '加州一號公路', 'BIG SUR CA 1', '大蘇爾海崖，經過比克斯比大橋', { halfWidth: 5.6, lanes: 'two' }),
];
