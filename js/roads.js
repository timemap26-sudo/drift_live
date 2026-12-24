// Real roads for the satellite mode. Runs are one-way: a grid, `run` metres of racing, then a run-out.
import { ROADS } from './roads-data.js';
import { SIGHTS } from './sights-data.js';

const road = (id, name, en, blurb, o) => ({
  id, name, en, blurb, time: 'day', verge: 1.4, barrier: 'rail', gold: 40000, open: true, sights: SIGHTS[id] || [], ...ROADS[id], ...o,
});
export const REAL = [
  road('northcoast', '台北北海岸', 'TAIWAN 2', '台 2 線石門到金山，貼著海岸走', { halfWidth: 6.4, lanes: 'four' }),
  road('taipei', '台北 101 市區', 'TAIPEI CITY', '信義路直衝 101，再繞忠孝東路', { halfWidth: 5.6, lanes: 'four' }),
  road('suhua', '蘇花公路', 'TAIWAN 9D', '台 9 丁舊線，從山頂一路彎下東澳灣', { halfWidth: 5, lanes: 'two' }),
  road('sunmoon', '日月潭', 'SUN MOON LAKE', '台 21 甲線環湖公路', { halfWidth: 5.2, lanes: 'two' }),
  road('alishan', '阿里山', 'ALISHAN', '台 18 線最後一段，爬上兩千公尺森林', { halfWidth: 5.2, lanes: 'two' }),
  road('goldengate', '金門大橋', 'GOLDEN GATE', '從舊金山市區開過大橋到馬林岬', { halfWidth: 8.4, lanes: 'freeway', bridge: [-1122.2, 346.8] }),
  road('yangming', '陽明山', 'TAIWAN 2A', '台 2 甲線山路，髮夾彎爬上小油坑', { halfWidth: 5.2, lanes: 'two' }),
  road('kenting', '墾丁龍磐', 'TAIWAN 26', '台 26 線，鵝鑾鼻往佳樂水的草原與海崖', { halfWidth: 5.6, lanes: 'two' }),
  road('us101', '舊金山灣區 101', 'US 101', '從舊金山機場旁一路衝到聖馬刁', { halfWidth: 8.4, lanes: 'freeway' }),
  road('i280', '舊金山灣區 280', 'INTERSTATE 280', '水晶泉水庫旁的丘陵高速公路', { halfWidth: 8.4, lanes: 'freeway' }),
  road('bigsur', '加州一號公路', 'BIG SUR CA 1', '大蘇爾海崖，經過比克斯比大橋', { halfWidth: 5.6, lanes: 'two' }),
  road('grandcanyon', '大峽谷', 'GRAND CANYON', '沿著南緣的懸崖頂開', { halfWidth: 5.4, lanes: 'two' }),
  road('monument', '紀念碑谷', 'US 163', '阿甘停下腳步的那條筆直公路', { halfWidth: 5.6, lanes: 'two' }),
  road('fuji', '富士山', 'FUJI SUBARU LINE', '一路爬到標高 2300 公尺的五合目', { halfWidth: 5.2, lanes: 'two' }),
  road('paris', '巴黎', 'PARIS', '凱旋門、香榭麗舍到艾菲爾鐵塔', { halfWidth: 7, lanes: 'freeway' }),
  road('amalfi', '阿瑪菲海岸', 'AMALFI COAST', '義大利的懸崖海岸公路', { halfWidth: 5, lanes: 'two' }),
  road('greatocean', '大洋路', 'GREAT OCEAN ROAD', '澳洲十二使徒岩旁的海崖', { halfWidth: 5.6, lanes: 'two' }),
];
