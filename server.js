/**
 * 安巡智检 · 多账户版
 * 零依赖 Node 服务（Node 18+）：账号、照片隔离存储、隐患台账、xlsx 导出、站内共享
 *
 * 启动：node server.js        默认 http://0.0.0.0:8799
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const APP = __dirname;
const PUBLIC = path.join(APP, 'public');
const DATA = path.join(APP, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const SHARES = path.join(DATA, 'shares');
const DB_FILE = path.join(DATA, 'db.json');

const CFG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(APP, 'config.json'), 'utf8')); }
  catch { return {}; }
})();
const PORT = Number(process.env.PORT || CFG.port || 8799);
const AI_KEY = process.env.ZHIPU_API_KEY || CFG.apiKey || '';
const AI_VISION = CFG.visionModel || 'glm-4.6v-flash';
const AI_TEXT = CFG.textModel || 'glm-4.7-flash';
const DS_KEY = process.env.DEEPSEEK_API_KEY || CFG.deepseekApiKey || '';
const DS_BASE = String(CFG.deepseekBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
const DS_VISION = CFG.deepseekVisionModel || 'deepseek-flash';
const VISION_MODE = String(CFG.visionMode || 'dual').toLowerCase(); // dual | zhipu | deepseek

/* ---------------- 判定依据库（外链均为官方/政府网站） ---------------- */
const REFS = [
  {
    id: 'r_huagong',
    title: '化工和危险化学品生产经营单位重大生产安全事故隐患判定标准（试行）',
    code: '安监总管三〔2017〕121号',
    clause: '第十二条、第十五条、第十八条',
    text: '十二、涉及可燃和有毒有害气体泄漏的场所未按国家标准设置检测报警装置，爆炸危险场所未按国家标准安装使用防爆电气设备。\n十五、安全阀、爆破片等安全附件未正常投用。\n十八、未按照国家标准制定动火、进入受限空间等特殊作业管理制度，或者制度未有效执行。',
    url: 'https://www.mem.gov.cn/gk/gwgg/agwzlfl/gfxwj/2017/201711/t20171114_242809.shtml',
    site: '应急管理部',
    keywords: ['化工和危险化学品', '121号', '重大生产安全事故隐患判定标准', '防爆电气', '检测报警', '安全阀', '爆破片', '特殊作业', '动火', '受限空间', '重大隐患'],
  },
  {
    id: 'r_gongmao',
    title: '工贸企业重大事故隐患判定标准',
    code: '应急管理部令第10号（2023年5月15日施行）',
    clause: '第十一条、第十三条',
    text: '第十一条（十）未落实粉尘清理制度，造成作业现场积尘严重的。\n第十三条（二）未落实有限空间作业审批，或者未执行“先通风、再检测、后作业”要求，或者作业现场未设置监护人员的。',
    url: 'https://www.gov.cn/gongbao/2023/issue_10566/202307/content_6890788.html',
    site: '中国政府网 · 国务院公报',
    keywords: ['工贸企业', '第10号', '粉尘', '积尘', '有限空间', '先通风', '重大事故隐患判定标准'],
  },
  {
    id: 'r_30871',
    title: '危险化学品企业特殊作业安全规范 GB 30871-2022',
    code: 'GB 30871-2022（2023年4月1日实施）',
    clause: '4.3、5.5.2、6.5、6.8、8.2',
    text: '4.3 进入作业现场的人员应正确佩戴满足 GB 39800.1 要求的个体防护装备。\n5.5.2 固定动火区不应设置在火灾爆炸危险场所，距火灾爆炸危险场所的厂房、库房、罐区、设备等不应小于 30 m。\n6.5 受限空间作业应配置移动式气体检测报警仪，连续检测可燃气体、有毒气体及氧气浓度，并每 2 h 记录 1 次。\n6.8 a）监护人应在受限空间外进行全程监护，不应在无任何防护措施的情况下探入或进入受限空间。\n8.2 b）高处作业人员应正确配戴符合 GB 6095 要求的安全带。',
    url: 'http://yjglj.wuhai.gov.cn/ajj/ywgz/zcfgyxwxc/1416011/2023042010423320471.pdf',
    site: '乌海市应急管理局（标准原文 PDF）',
    keywords: ['30871', 'GB 30871', '特殊作业', '动火', '受限空间', '高处作业', '安全带', '监护人', '个体防护', '盲板', '吊装', '临时用电'],
  },
  {
    id: 'r_591',
    title: '危险化学品安全管理条例',
    code: '国务院令第591号',
    clause: '第四条',
    text: '第四条 危险化学品单位应当具备法律、行政法规规定和国家标准、行业标准要求的安全条件，建立、健全安全管理规章制度和岗位安全责任制度，对从业人员进行安全教育、法制教育和岗位技术培训。',
    penalty: '第八十条：生产、储存、使用危险化学品的单位有下列情形之一的，由安全生产监督管理部门责令改正，处5万元以上10万元以下的罚款；拒不改正的，责令停产停业整顿直至由原发证机关吊销其相关许可证件，并由工商行政管理部门责令其办理经营范围变更登记或者吊销其营业执照；有关责任人员构成犯罪的，依法追究刑事责任：（二）未根据其生产、储存的危险化学品的种类和危险特性，在作业场所设置相关安全设施、设备，或者未按照国家标准、行业标准或者国家有关规定对安全设施、设备进行经常性维护、保养的；（四）未将危险化学品储存在专用仓库内，或者未将剧毒化学品以及储存数量构成重大危险源的其他危险化学品在专用仓库内单独存放的；（五）危险化学品的储存方式、方法或者储存数量不符合国家标准或者国家有关规定的；（六）危险化学品专用仓库不符合国家标准、行业标准的要求的；（七）未对危险化学品专用仓库的安全设施、设备定期进行检测、检验的。',
    url: 'https://www.gov.cn/zhengce/2011-03/11/content_2602576.htm',
    site: '中国政府网',
    keywords: ['591', '危险化学品安全管理条例', '危险化学品', '危化品', '储存', '经营', '使用'],
  },
  {
    id: 'r_gb50016',
    title: '建筑设计防火规范 GB 50016-2014（2018年版）',
    code: 'GB 50016-2014（2018年版）',
    clause: '厂房仓库防火、防火间距、消防车道、安全出口等',
    text: '规范对厂房和仓库的耐火等级、防火分区、防火间距、消防车道、安全疏散等作出规定。具体条款请打开官方原文按条号核对。',
    url: 'https://js.119.gov.cn/group1/M00/00/2A/ZYS-ZGGBFj-AOZ0tAPsQY2jkRlc339.pdf?attname=%E5%BB%BA%E7%AD%91%E8%AE%BE%E8%AE%A1%E9%98%B2%E7%81%AB%E8%A7%84%E8%8C%83GB+50016-2014%EF%BC%882018%EF%BC%89.pdf',
    site: '江苏省消防救援总队（标准原文 PDF）',
    keywords: ['50016', '建筑设计防火规范', '防火间距', '防火门', '疏散通道', '安全出口', '消防车道', '耐火等级', '防火分区'],
  },
  {
    id: 'r_gb50054',
    title: '低压配电设计规范 GB 50054-2011',
    code: 'GB 50054-2011',
    clause: '配电装置、配电线路、电击防护与接地等',
    text: '规范对低压配电装置的选择、布置、导线截面、保护电器、电击防护等作出规定。具体条款请在国家“国家标准全文公开系统”打开原文核对。',
    url: 'https://openstd.samr.gov.cn/bzgk/std/std_list?p.p1=0&p.p90=circulation_date&p.p91=desc&p.p2=GB%2050054',
    site: '国家标准全文公开系统',
    keywords: ['50054', '低压配电', '配电箱', '配电柜', '配电室', '电线', '电缆', '漏电', '接地', '裸露', '接线端子', '电气'],
  },
  {
    id: 'r_gb50140',
    title: '建筑灭火器配置设计规范 GB 50140-2005',
    code: 'GB 50140-2005',
    clause: '灭火器配置数量、位置与选型等',
    text: '规范对建筑灭火器的配置数量、最大保护距离和选型等作出规定。具体条款请在国家“国家标准全文公开系统”打开原文核对。',
    url: 'https://openstd.samr.gov.cn/bzgk/std/std_list?p.p1=0&p.p90=circulation_date&p.p91=desc&p.p2=GB%2050140',
    site: '国家标准全文公开系统',
    keywords: ['50140', '灭火器', '消防器材', '消防设施', '消火栓'],
  },
  {
    id: 'r_xiaofang',
    title: '中华人民共和国消防法（2019年修正）',
    code: '2019年4月23日修正',
    clause: '第二十八条、第六十条',
    text: '第二十八条 任何单位、个人不得损坏、挪用或者擅自拆除、停用消防设施、器材，不得埋压、圈占、遮挡消火栓或者占用防火间距，不得占用、堵塞、封闭疏散通道、安全出口、消防车通道。人员密集场所的门窗不得设置影响逃生和灭火救援的障碍物。\n第六十条 单位违反本法规定，有下列行为之一的，责令改正，处五千元以上五万元以下罚款：（三）占用、堵塞、封闭疏散通道、安全出口或者有其他妨碍安全疏散行为的。',
    penalty: '第六十条：单位违反本法规定，有下列行为之一的，责令改正，处五千元以上五万元以下罚款：（三）占用、堵塞、封闭疏散通道、安全出口或者有其他妨碍安全疏散行为的。',
    url: 'http://www.npc.gov.cn/npc/c2/c30834/201906/t20190608_298042.html',
    site: '中国人大网',
    keywords: ['消防法', '疏散通道', '安全出口', '应急通道', '生命通道', '消防车通道', '消火栓', '防火间距', '堵塞', '占用通道'],
  },
  {
    id: 'r_aqsc',
    title: '中华人民共和国安全生产法（2021年修正）',
    code: '2021年6月10日修正',
    clause: '第五十四条',
    text: '第五十四条 从业人员有权对本单位安全生产工作中存在的问题提出批评、检举、控告；有权拒绝违章指挥和强令冒险作业。',
    penalty: '第九十九条：生产经营单位有下列行为之一的，责令限期改正，处五万元以下的罚款；逾期未改正的，处五万元以上二十万元以下的罚款，对其直接负责的主管人员和其他直接责任人员处一万元以上二万元以下的罚款；情节严重的，责令停产停业整顿；构成犯罪的，依照刑法有关规定追究刑事责任：（一）未在有较大危险因素的生产经营场所和有关设施、设备上设置明显的安全警示标志的；（二）安全设备的安装、使用、检测、改造和报废不符合国家标准或者行业标准的；（三）未对安全设备进行经常性维护、保养和定期检测的；（五）未为从业人员提供符合国家标准或者行业标准的劳动防护用品的；（七）使用应当淘汰的危及生产安全的工艺、设备的。\n第一百零二条：生产经营单位未采取措施消除事故隐患的，责令立即消除或者限期消除，处五万元以下的罚款；生产经营单位拒不执行的，责令停产停业整顿，对其直接负责的主管人员和其他直接责任人员处五万元以上十万元以下的罚款；构成犯罪的，依照刑法有关规定追究刑事责任。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml',
    site: '应急管理部',
    keywords: ['安全生产法'],
  },
  {
    id: 'r_aqsc41',
    title: '中华人民共和国安全生产法（2021年修正）',
    code: '2021年6月10日修正',
    clause: '第四十一条',
    text: '第四十一条 生产经营单位应当建立安全风险分级管控制度，按照安全风险分级采取相应的管控措施。\n生产经营单位应当建立健全并落实生产安全事故隐患排查治理制度，采取技术、管理措施，及时发现并消除事故隐患。\n事故隐患排查治理情况应当如实记录，并通过职工大会或者职工代表大会、信息公示栏等方式向从业人员通报。\n其中，重大事故隐患排查治理情况应当及时向负有安全生产监督管理职责的部门和职工大会或者职工代表大会报告。\n县级以上地方各级人民政府负有安全生产监督管理职责的部门应当将重大事故隐患纳入相关信息系统，建立健全重大事故隐患治理督办制度，督促生产经营单位消除重大事故隐患。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml',
    site: '应急管理部',
    keywords: ['隐患排查治理制度', '第四十一条', '风险分级管控', '隐患排查治理', '隐患台账', '未如实记录', '未通报', '重大事故隐患报告'],
  },
];
/* ================= v37：法律库（分类 + 条文摘录 + 罚款项） ================= */
const LAW_CATS = ['综合管理', '消防安全', '电气安全', '危险化学品', '工贸行业', '特种作业', '劳动防护', '特种设备', '应急管理', '标准规范'];
const LAW_CAT = {
  r_aqsc: '综合管理', r_aqsc41: '综合管理', r_aqsc21: '综合管理', r_aqsc28: '综合管理', r_aqsc35: '综合管理',
  r_xiaofang: '消防安全', r_xiaofang16: '消防安全', r_gb50140: '消防安全', r_gb50054: '电气安全',
  r_huagong: '危险化学品', r_591: '危险化学品', r_gongmao: '工贸行业', r_30871: '特种作业', r_tzzy: '特种作业',
  r_aqsc45: '劳动防护', r_tzsb: '特种设备', r_yjtl: '应急管理', r_gb50016: '标准规范',
};
const LAW_ARTICLES = {
  r_aqsc41: [{ no: '第四十一条', text: '生产经营单位应当建立安全风险分级管控制度，按照安全风险分级采取相应的管控措施。\n生产经营单位应当建立健全并落实生产安全事故隐患排查治理制度，采取技术、管理措施，及时发现并消除事故隐患。\n事故隐患排查治理情况应当如实记录，并通过职工大会或者职工代表大会、信息公示栏等方式向从业人员通报。\n其中，重大事故隐患排查治理情况应当及时向负有安全生产监督管理职责的部门和职工大会或者职工代表大会报告。\n县级以上地方各级人民政府负有安全生产监督管理职责的部门应当将重大事故隐患纳入相关信息系统，建立健全重大事故隐患治理督办制度，督促生产经营单位消除重大事故隐患。' }],
  r_aqsc: [{ no: '第五十四条', text: '从业人员有权对本单位安全生产工作中存在的问题提出批评、检举、控告；有权拒绝违章指挥和强令冒险作业。' }],
  r_xiaofang: [
    { no: '第二十八条', text: '任何单位、个人不得损坏、挪用或者擅自拆除、停用消防设施、器材，不得埋压、圈占、遮挡消火栓或者占用防火间距，不得占用、堵塞、封闭疏散通道、安全出口、消防车通道。人员密集场所的门窗不得设置影响逃生和灭火救援的障碍物。' },
    { no: '第六十条', text: '单位违反本法规定，有下列行为之一的，责令改正，处五千元以上五万元以下罚款：……（三）占用、堵塞、封闭疏散通道、安全出口或者有其他妨碍安全疏散行为的。', pen: '第六十条：单位违反本法规定，有下列行为之一的，责令改正，处五千元以上五万元以下罚款：（三）占用、堵塞、封闭疏散通道、安全出口或者有其他妨碍安全疏散行为的。' },
  ],
  r_huagong: [
    { no: '十二', text: '涉及可燃和有毒有害气体泄漏的场所未按国家标准设置检测报警装置，爆炸危险场所未按国家标准安装使用防爆电气设备。' },
    { no: '十五', text: '安全阀、爆破片等安全附件未正常投用。' },
    { no: '十八', text: '未按照国家标准制定动火、进入受限空间等特殊作业管理制度，或者制度未有效执行。' },
  ],
  r_gongmao: [
    { no: '第十一条（十）', text: '未落实粉尘清理制度，造成作业现场积尘严重的。' },
    { no: '第十三条（二）', text: '未落实有限空间作业审批，或者未执行“先通风、再检测、后作业”要求，或者作业现场未设置监护人员的。' },
  ],
  r_30871: [
    { no: '4.3', text: '进入作业现场的人员应正确佩戴满足 GB 39800.1 要求的个体防护装备。' },
    { no: '5.5.2', text: '固定动火区不应设置在火灾爆炸危险场所，距火灾爆炸危险场所的厂房、库房、罐区、设备等不应小于 30 m。' },
    { no: '6.5', text: '受限空间作业应配置移动式气体检测报警仪，连续检测可燃气体、有毒气体及氧气浓度，并每 2 h 记录 1 次。' },
    { no: '6.8 a）', text: '监护人应在受限空间外进行全程监护，不应在无任何防护措施的情况下探入或进入受限空间。' },
    { no: '8.2 b）', text: '高处作业人员应正确配戴符合 GB 6095 要求的安全带。' },
  ],
  r_591: [{ no: '第四条', text: '危险化学品单位应当具备法律、行政法规规定和国家标准、行业标准要求的安全条件，建立、健全安全管理规章制度和岗位安全责任制度，对从业人员进行安全教育、法制教育和岗位技术培训。' }],
  r_gb50016: [], r_gb50054: [], r_gb50140: [],
};
[
  { id: 'r_aqsc21', title: '中华人民共和国安全生产法（2021年修正）', code: '2021年6月10日修正', clause: '第二十一条',
    text: '第二十一条 生产经营单位的主要负责人对本单位安全生产工作负有下列职责：（一）建立健全并落实本单位全员安全生产责任制，加强安全生产标准化建设；（二）组织制定并实施本单位安全生产规章制度和操作规程；（三）组织制定并实施本单位安全生产教育和培训计划；（四）保证本单位安全生产投入的有效实施；（五）组织建立并落实安全风险分级管控和隐患排查治理双重预防工作机制，督促、检查本单位的安全生产工作，及时消除生产安全事故隐患；（六）组织制定并实施本单位的生产安全事故应急救援预案；（七）及时、如实报告生产安全事故。',
    penalty: '第九十四条：生产经营单位的主要负责人未履行本法规定的安全生产管理职责的，责令限期改正，处二万元以上五万元以下的罚款；逾期未改正的，处五万元以上十万元以下的罚款，责令生产经营单位停产停业整顿。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml', site: '应急管理部',
    keywords: ['主要负责人', '第一责任人', '全员安全生产责任制', '安全生产责任制', '未履行', '职责'],
    articles: [{ no: '第二十一条', text: '生产经营单位的主要负责人对本单位安全生产工作负有下列职责：（一）建立健全并落实本单位全员安全生产责任制，加强安全生产标准化建设；（二）组织制定并实施本单位安全生产规章制度和操作规程；（三）组织制定并实施本单位安全生产教育和培训计划；（四）保证本单位安全生产投入的有效实施；（五）组织建立并落实安全风险分级管控和隐患排查治理双重预防工作机制，督促、检查本单位的安全生产工作，及时消除生产安全事故隐患；（六）组织制定并实施本单位的生产安全事故应急救援预案；（七）及时、如实报告生产安全事故。' }] },
  { id: 'r_aqsc28', title: '中华人民共和国安全生产法（2021年修正）', code: '2021年6月10日修正', clause: '第二十八条',
    text: '第二十八条 生产经营单位应当对从业人员进行安全生产教育和培训，保证从业人员具备必要的安全生产知识，熟悉有关的安全生产规章制度和安全操作规程，掌握本岗位的安全操作技能，了解事故应急处理措施，知悉自身在安全生产方面的权利和义务。未经安全生产教育和培训合格的从业人员，不得上岗作业。',
    penalty: '第九十七条：生产经营单位有下列行为之一的，责令限期改正，处十万元以下的罚款；逾期未改正的，责令停产停业整顿，并处十万元以上二十万元以下的罚款，对其直接负责的主管人员和其他直接责任人员处二万元以上五万元以下的罚款：（三）未按照规定对从业人员、被派遣劳动者、实习学生进行安全生产教育和培训，或者未按照规定如实告知有关的安全生产事项的。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml', site: '应急管理部',
    keywords: ['教育培训', '安全培训', '三级教育', '未经培训', '上岗作业', '培训档案'],
    articles: [{ no: '第二十八条', text: '生产经营单位应当对从业人员进行安全生产教育和培训，保证从业人员具备必要的安全生产知识，熟悉有关的安全生产规章制度和安全操作规程，掌握本岗位的安全操作技能，了解事故应急处理措施，知悉自身在安全生产方面的权利和义务。未经安全生产教育和培训合格的从业人员，不得上岗作业。' }] },
  { id: 'r_aqsc35', title: '中华人民共和国安全生产法（2021年修正）', code: '2021年6月10日修正', clause: '第三十五条',
    text: '第三十五条 生产经营单位应当在有较大危险因素的生产经营场所和有关设施、设备上，设置明显的安全警示标志。',
    penalty: '第九十九条：生产经营单位有下列行为之一的，责令限期改正，处五万元以下的罚款；逾期未改正的，处五万元以上二十万元以下的罚款，对其直接负责的主管人员和其他直接责任人员处一万元以上二万元以下的罚款；情节严重的，责令停产停业整顿；构成犯罪的，依照刑法有关规定追究刑事责任：（一）未在有较大危险因素的生产经营场所和有关设施、设备上设置明显的安全警示标志的。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml', site: '应急管理部',
    keywords: ['安全警示标志', '警示标志', '标识缺失', '无警示', '当心触电', '当心机械伤害', '安全标志'],
    articles: [{ no: '第三十五条', text: '生产经营单位应当在有较大危险因素的生产经营场所和有关设施、设备上，设置明显的安全警示标志。' }] },
  { id: 'r_aqsc45', title: '中华人民共和国安全生产法（2021年修正）', code: '2021年6月10日修正', clause: '第四十五条',
    text: '第四十五条 生产经营单位必须为从业人员提供符合国家标准或者行业标准的劳动防护用品，并监督、教育从业人员按照使用规则佩戴、使用。',
    penalty: '第九十九条：生产经营单位有下列行为之一的，责令限期改正，处五万元以下的罚款；逾期未改正的，处五万元以上二十万元以下的罚款，对其直接负责的主管人员和其他直接责任人员处一万元以上二万元以下的罚款；情节严重的，责令停产停业整顿；构成犯罪的，依照刑法有关规定追究刑事责任：（五）未为从业人员提供符合国家标准或者行业标准的劳动防护用品的。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/fg/202107/t20210716_416558.shtml', site: '应急管理部',
    keywords: ['劳动防护用品', '劳保用品', '安全帽', '防护手套', '防护眼镜', '未佩戴', '未穿戴'],
    articles: [{ no: '第四十五条', text: '生产经营单位必须为从业人员提供符合国家标准或者行业标准的劳动防护用品，并监督、教育从业人员按照使用规则佩戴、使用。' }] },
  { id: 'r_xiaofang16', title: '中华人民共和国消防法（2019年修正）', code: '2019年4月23日修正', clause: '第十六条',
    text: '第十六条 机关、团体、企业、事业等单位应当履行下列消防安全职责：（一）落实消防安全责任制，制定本单位的消防安全制度、消防安全操作规程，制定灭火和应急疏散预案；（二）按照国家标准、行业标准配置消防设施、器材，设置消防安全标志，并定期组织检验、维修，确保完好有效；（三）对建筑消防设施每年至少进行一次全面检测，确保完好有效，检测记录应当完整准确，存档备查；（四）保障疏散通道、安全出口、消防车通道畅通，保证防火防烟分区、防火间距符合消防技术标准；（五）组织防火检查，及时消除火灾隐患；（六）组织进行有针对性的消防演练；（七）法律、法规规定的其他消防安全职责。',
    url: 'http://www.npc.gov.cn/npc/c2/c30834/201906/t20190608_298042.html', site: '中国人大网',
    keywords: ['消防设施', '消防器材', '灭火器', '消火栓', '防火检查', '消防演练', '消防安全职责', '消防标志'],
    articles: [{ no: '第十六条', text: '机关、团体、企业、事业等单位应当履行下列消防安全职责：（一）落实消防安全责任制，制定本单位的消防安全制度、消防安全操作规程，制定灭火和应急疏散预案；（二）按照国家标准、行业标准配置消防设施、器材，设置消防安全标志，并定期组织检验、维修，确保完好有效；（三）对建筑消防设施每年至少进行一次全面检测，确保完好有效，检测记录应当完整准确，存档备查；（四）保障疏散通道、安全出口、消防车通道畅通，保证防火防烟分区、防火间距符合消防技术标准；（五）组织防火检查，及时消除火灾隐患；（六）组织进行有针对性的消防演练；（七）法律、法规规定的其他消防安全职责。' }] },
  { id: 'r_tzzy', title: '特种作业人员安全技术培训考核管理规定', code: '原国家安监总局令第30号（2015年修正）', clause: '第五条',
    text: '第五条 特种作业人员必须经专门的安全技术培训并考核合格，取得《中华人民共和国特种作业操作证》（以下简称特种作业操作证）后，方可上岗作业。',
    url: 'https://www.mem.gov.cn/fw/flfgbz/bz/bzwb/201507/t20150713_233553.shtml', site: '应急管理部',
    keywords: ['特种作业', '操作证', '持证上岗', '无证上岗', '电工证', '焊工证', '高处作业证', '特种作业操作证'],
    articles: [{ no: '第五条', text: '特种作业人员必须经专门的安全技术培训并考核合格，取得《中华人民共和国特种作业操作证》（以下简称特种作业操作证）后，方可上岗作业。' }] },
  { id: 'r_yjtl', title: '生产安全事故应急条例', code: '国务院令第708号', clause: '第八条',
    text: '第八条 县级以上地方人民政府以及县级以上人民政府负有安全生产监督管理职责的部门，乡、镇人民政府以及街道办事处等地方人民政府派出机关，应当至少每2年组织1次生产安全事故应急救援预案演练。易燃易爆物品、危险化学品等危险物品的生产、经营、储存、运输单位，矿山、金属冶炼、城市轨道交通运营、建筑施工单位，以及宾馆、商场、娱乐场所、旅游景区等人员密集场所经营单位，应当至少每半年组织1次生产安全事故应急救援预案演练，并将演练情况报送所在地县级以上地方人民政府负有安全生产监督管理职责的部门。',
    url: 'https://www.gov.cn/zhengce/content/2019-02/17/content_5366682.htm', site: '中国政府网',
    keywords: ['应急演练', '应急预案', '应急救援', '未演练', '应急物资'],
    articles: [{ no: '第八条', text: '县级以上地方人民政府以及县级以上人民政府负有安全生产监督管理职责的部门，乡、镇人民政府以及街道办事处等地方人民政府派出机关，应当至少每2年组织1次生产安全事故应急救援预案演练。易燃易爆物品、危险化学品等危险物品的生产、经营、储存、运输单位，矿山、金属冶炼、城市轨道交通运营、建筑施工单位，以及宾馆、商场、娱乐场所、旅游景区等人员密集场所经营单位，应当至少每半年组织1次生产安全事故应急救援预案演练，并将演练情况报送所在地县级以上地方人民政府负有安全生产监督管理职责的部门。' }] },
  { id: 'r_tzsb', title: '中华人民共和国特种设备安全法', code: '2013年6月29日通过', clause: '第三十九条、第四十条',
    text: '第三十九条 特种设备使用单位应当对其使用的特种设备的安全附件、安全保护装置进行定期校验、检修，并作出记录。\n第四十条 特种设备使用单位应当按照安全技术规范的要求，在检验合格有效期届满前一个月向特种设备检验机构提出定期检验要求。未经定期检验或者检验不合格的特种设备，不得继续使用。',
    url: 'https://www.samr.gov.cn/', site: '国家市场监督管理总局',
    keywords: ['特种设备', '压力容器', '压力管道', '锅炉', '起重机械', '叉车', '电梯', '定期检验', '未经检验'],
    articles: [
      { no: '第三十九条', text: '特种设备使用单位应当对其使用的特种设备的安全附件、安全保护装置进行定期校验、检修，并作出记录。' },
      { no: '第四十条', text: '特种设备使用单位应当按照安全技术规范的要求，在检验合格有效期届满前一个月向特种设备检验机构提出定期检验要求。未经定期检验或者检验不合格的特种设备，不得继续使用。' },
    ] },
].forEach(r => { REFS.push(r); if (r.cat && !LAW_CAT[r.id]) LAW_CAT[r.id] = r.cat; });
REFS.forEach(r => {
  if (!r.cat) r.cat = LAW_CAT[r.id] || '综合管理';
  if (!Array.isArray(r.articles)) r.articles = LAW_ARTICLES[r.id] || [];
});
const ARTICLE_BRIEF = REFS.filter(r => r.articles && r.articles.length)
  .map(r => `[${r.id}] ${r.title}（${r.code}）\n` + r.articles.map(a => `  · ${a.no}：${String(a.text).replace(/\s*\n+\s*/g, ' ')}`).join('\n')).join('\n');

function simplifyArt(v) { return String(v == null ? '' : v).replace(/[\s第条项（）()]/g, '').toLowerCase(); }
function findArticle(refId, artNo) {
  const r = REFS.find(x => x.id === refId);
  if (!r) return null;
  const key = simplifyArt(artNo);
  if (!key) return null;
  const a = (r.articles || []).find(x => { const k = simplifyArt(x.no); return k === key || k.startsWith(key) || key.startsWith(k); });
  return a ? { ref: r, art: a } : null;
}
/* 只认法律库里真实存在的「法规 + 条号」，找不到就丢弃，绝不编造法条 */
function resolveCites(raw) {
  const out = [];
  (Array.isArray(raw) ? raw : []).slice(0, 6).forEach(c => {
    if (!c || typeof c !== 'object') return;
    const found = findArticle(String(c.refId || '').trim(), c.article || c.no || c.art);
    if (!found) return;
    const art = found.art, r = found.ref;
    if (out.some(x => x.refId === r.id && simplifyArt(x.article) === simplifyArt(art.no))) return;
    out.push({
      refId: r.id, law: r.title, code: r.code, article: art.no, text: art.text,
      penalty: art.pen || r.penalty || '', site: r.site, officialUrl: r.url,
      url: '/law/' + r.id + '?art=' + encodeURIComponent(art.no),
    });
  });
  return out.slice(0, 4);
}
function pubLaw(r) {
  return { id: r.id, cat: r.cat || '综合管理', title: r.title, code: r.code, clause: r.clause, text: r.text, penalty: r.penalty || '', url: r.url, site: r.site, articles: r.articles || [] };
}
function normInspection(raw) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const src = (raw && typeof raw === 'object') ? raw : {};
  return {
    unit: s(src.unit, 60), industry: s(src.industry, 40), address: s(src.address, 120),
    checkDate: s(src.checkDate, 20), checkTime: s(src.checkTime, 20), place: s(src.place, 80),
    legalName: s(src.legalName, 30), legalJob: s(src.legalJob, 30), legalPhone: s(src.legalPhone, 30),
    siteName: s(src.siteName, 30), siteJob: s(src.siteJob, 30), sitePhone: s(src.sitePhone, 30),
    inspectors: s(src.inspectors, 60), lat: Number(src.lat) || 0, lng: Number(src.lng) || 0,
    checklist: normChecklist(src.checklist),
  };
}

function normChecklist(list) {
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const out = [];
  (Array.isArray(list) ? list : []).slice(0, 30).forEach(it => {
    if (!it || typeof it !== 'object') return;
    const t = s(it.t, 120);
    if (!t) return;
    let ref = s(it.ref, 30), art = s(it.art, 30);
    /* 只认法律库里真实存在的「法规 + 条号」，查不到就丢掉法条引用（保留检查事项文字），绝不挂错法条 */
    if (ref) {
      if (art) { const f = findArticle(ref, art); if (f) { ref = f.ref.id; art = f.art.no; } else { ref = ''; art = ''; } }
      else { const r = REFS.find(x => x.id === ref); if (r) ref = r.id; else ref = ''; }
    }
    out.push({ t, ref, art, done: Boolean(it.done) });
  });
  return out;
}
function normMarks(list) {
  return (Array.isArray(list) ? list : []).slice(0, 8).map(p => {
    const box = Array.isArray(p && p.box) && p.box.length === 4 ? p.box.map(n => Math.max(0, Math.min(1000, Math.round(Number(n) || 0)))) : null;
    return { name: String((p && p.name) || '').trim().slice(0, 40), img: Math.max(0, Math.min(8, Number(p && p.img) || 0)), box, manual: Boolean(p && p.manual) };
  }).filter(p => p.name);
}
/* ---- v42：执法文书 / 五定整改通知单字段修改留痕（谁在什么时候改了哪些字段） ---- */
const DOC_FIELD_LABELS = {
  unit: '被检查单位名称', industry: '行业/领域', address: '企业地址',
  checkDate: '检查日期', checkTime: '检查时间', place: '检查地点',
  legalName: '法定代表人', legalJob: '法定代表人职务', legalPhone: '法定代表人电话',
  siteName: '现场负责人', siteJob: '现场负责人职务', sitePhone: '现场负责人电话',
  inspectors: '检查人员', desc: '隐患描述', advice: '整改要求', problems: '问题点',
  orderOwner: '整改责任人（通知单）', orderDeadline: '整改期限（通知单）', orderMeasure: '整改措施（通知单）',
  orderFund: '整改资金（通知单）', orderEmergency: '应急预案（通知单）', orderAcceptor: '验收人（通知单）',
  orderNo: '通知单编号', orderService: '送达情况',
};
/* ---- v43：整改通知单送达登记（已签收/拒签/留置送达）+ 通知单年度连续编号 ---- */
const ORDER_SVC = { signed: '已签收', refused: '拒签', left: '留置送达' };
function svcSnapshot(sv) {
  if (!sv || !sv.state) return '';
  const s = v => String(v == null ? '' : v).trim();
  return [
    ORDER_SVC[sv.state] || sv.state,
    s(sv.receiver) ? '受送达人：' + s(sv.receiver) : '',
    s(sv.witness) ? '见证人：' + s(sv.witness) : '',
    s(sv.note) ? '说明：' + s(sv.note) : '',
  ].filter(Boolean).join('｜');
}
function nextOrderNo(userId) {
  const y = bjYmd().slice(0, 4);
  if (!DB.orderSeq || typeof DB.orderSeq !== 'object') DB.orderSeq = {};
  const k = userId + ':' + y;
  let n = Number(DB.orderSeq[k]) || 0;
  for (const h of DB.hazards) {   // 老记录里已有编号时取最大值兜底，保证不复用
    if (!h || h.userId !== userId || !h.order || !h.order.no) continue;
    const m = /^ZD-(\d{4})-(\d+)$/.exec(String(h.order.no));
    if (m && m[1] === y) n = Math.max(n, Number(m[2]) || 0);
  }
  n += 1;
  DB.orderSeq[k] = n;
  return `ZD-${y}-${String(n).padStart(4, '0')}`;
}
function docFieldSnap(h) {
  const i = (h && h.inspection) || {};
  const o = (h && h.order) || {};
  const s = v => String(v == null ? '' : v).trim();
  return {
    unit: s(i.unit || h.unit), industry: s(i.industry || h.industry), address: s(i.address),
    checkDate: s(i.checkDate), checkTime: s(i.checkTime), place: s(i.place || h.location),
    legalName: s(i.legalName), legalJob: s(i.legalJob), legalPhone: s(i.legalPhone),
    siteName: s(i.siteName), siteJob: s(i.siteJob), sitePhone: s(i.sitePhone),
    inspectors: s(i.inspectors || h.inspector || h.reporterName),
    desc: s(h.desc), advice: s(h.advice),
    problems: (Array.isArray(h.problems) ? h.problems.map(p => (p && p.name) || '').filter(Boolean).join('；') : ''),
    orderOwner: s(o.owner), orderDeadline: s(o.deadline), orderMeasure: s(o.measure),
    orderFund: s(o.fund), orderEmergency: s(o.emergency), orderAcceptor: s(o.acceptor),
    orderNo: s(o.no), orderService: svcSnapshot(o.service),
  };
}
function docFieldChanges(before, after) {
  const out = [];
  Object.keys(DOC_FIELD_LABELS).forEach(k => { if (before[k] !== after[k]) out.push({ field: k, label: DOC_FIELD_LABELS[k] }); });
  return out.slice(0, 20);
}
function pushDocEdit(h, me, changes) {
  if (!Array.isArray(h.docEdits)) h.docEdits = [];
  h.docEdits.push({ at: nowISO(), by: (me && me.nickname) || '', changes });
  if (h.docEdits.length > 30) h.docEdits = h.docEdits.slice(-30);
}
function matchRefs(basis, refIds, type) {
  const picked = [];
  if (Array.isArray(refIds)) {
    for (const id of refIds) {
      const r = REFS.find(x => x.id === id);
      if (r && !picked.includes(r)) picked.push(r);
    }
  }
  if (picked.length) return picked.slice(0, 3);
  const b = String(basis || '');
  if (b.trim()) {
    for (const r of REFS) {
      if (r.keywords.some(k => b.toLowerCase().includes(k.toLowerCase()))) {
        if (!picked.includes(r)) picked.push(r);
      }
    }
  }
  if (!picked.length && type) {
    const map = { '电气': 'r_gb50054', '消防': 'r_gb50140', '受限空间': 'r_30871', '高处作业': 'r_30871', '化学品': 'r_591', '标识缺失': 'r_huagong', '机械': 'r_30871' };
    const r = REFS.find(x => x.id === map[type]);
    if (r) picked.push(r);
  }
  return picked.slice(0, 2);
}
const REF_BRIEF = REFS.map(r => `[${r.id}] ${r.title}（${r.code}）要点：${r.clause}`).join('\n');

for (const d of [DATA, UPLOADS, SHARES]) fs.mkdirSync(d, { recursive: true });

/* ---------------- 存储 ---------------- */
function loadDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { users: [], hazards: [], shares: [], feedback: [], sessions: {} }; }
}
let DB = loadDB();
if (!Array.isArray(DB.feedback)) DB.feedback = [];
if (!Array.isArray(DB.passwordRequests)) DB.passwordRequests = [];
if (!Array.isArray(DB.colleagueRequests)) DB.colleagueRequests = [];
if (!Array.isArray(DB.shares)) DB.shares = [];
if (!Array.isArray(DB.exportShares)) DB.exportShares = [];
if (!Array.isArray(DB.linkShares)) DB.linkShares = [];
if (!DB.sessions || typeof DB.sessions !== 'object') DB.sessions = {};
if (!DB.orderSeq || typeof DB.orderSeq !== 'object') DB.orderSeq = {};
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.writeFile(DB_FILE, JSON.stringify(DB), err => { if (err) console.error('保存失败', err); });
  }, 80);
}
function saveNow() { fs.writeFileSync(DB_FILE, JSON.stringify(DB)); }

/* ---------------- 工具 ---------------- */
const nowISO = () => new Date().toISOString();
// 北京时间（UTC+8）日期 YYYY-MM-DD：编号、导出文件名一律按北京时间，避免凌晨 0–8 点编号日期比实际检查日期早一天
const bjYmd = (d = new Date()) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const rid = (n = 10) => crypto.randomBytes(n).toString('hex');
const uid = () => 'u' + rid(6);
const hid = () => 'h' + rid(6);
const PUB_ID_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function genPublicId() {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += PUB_ID_CHARS[crypto.randomInt(0, PUB_ID_CHARS.length)];
  } while (DB.users.some(u => u.publicId === code));
  return code;
}
function ensurePublicIds() {
  let dirty = false;
  for (const u of DB.users) {
    if (!u.publicId) { u.publicId = genPublicId(); dirty = true; }
  }
  if (dirty) saveNow();
}
ensurePublicIds();
function areColleagues(a, b) {
  if (!a || !b || a === b) return false;
  return DB.colleagueRequests.some(r => r.status === 'accepted' &&
    ((r.fromId === a && r.toId === b) || (r.fromId === b && r.toId === a)));
}
function colleagueListOf(userId) {
  const out = [];
  for (const r of DB.colleagueRequests) {
    if (r.status !== 'accepted') continue;
    if (r.fromId !== userId && r.toId !== userId) continue;
    const otherId = r.fromId === userId ? r.toId : r.fromId;
    const u = DB.users.find(x => x.id === otherId);
    if (u && !u.disabled && !out.some(x => x.id === u.id)) out.push({ ...safeUser(u), since: r.respondedAt || r.createdAt });
  }
  return out.sort((a, b) => a.nickname.localeCompare(b.nickname, 'zh'));
}

function hashPass(pass, salt) {
  if (!pass) return '';
  return crypto.scryptSync(String(pass), salt, 32).toString('hex');
}
// v35：三类身份（政府执法部门 / 企业自查 / 检查机构），同一个系统三套首页
const SECTOR_KEYS = ['gov', 'ent', 'org'];
const SECTOR_NAMES = { gov: '政府执法部门', ent: '企业自查', org: '检查机构' };
function normalizeSector(v) { return SECTOR_KEYS.includes(v) ? v : 'ent'; }
function sectorOfUser(u) {
  if (!u) return 'ent';
  if (u.role === 'admin') return 'admin';
  return normalizeSector(u.sector);
}
function safeUser(u) {
  const sec = sectorOfUser(u);
  return { id: u.id, publicId: u.publicId || '', nickname: u.nickname, role: u.role, sector: sec, sectorName: SECTOR_NAMES[sec] || '', createdAt: u.createdAt, disabled: Boolean(u.disabled) };
}
function safePassReq(r, includeCode = false) {
  const o = {
    id: r.id, userId: r.userId, nickname: r.nickname, note: r.note || '',
    status: r.status, createdAt: r.createdAt,
    reviewedAt: r.reviewedAt || null, usedAt: r.usedAt || null,
  };
  if (includeCode) o.code = r.code;
  return o;
}
function setUserPassword(user, password) {
  user.salt = rid(8);
  user.passHash = hashPass(password, user.salt);
}
function killUserSessions(userId) {
  let n = 0;
  for (const [tk, s] of Object.entries(DB.sessions)) {
    if (s.userId === userId) { delete DB.sessions[tk]; n++; }
  }
  return n;
}
function json(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}
function text(res, code, str, type = 'text/plain; charset=utf-8') {
  const body = Buffer.from(str, 'utf8');
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': body.length });
  res.end(body);
}
function readBody(req, limit = 40 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('内容太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

function authUser(req, url) {
  let token = '';
  const h = req.headers['authorization'] || '';
  if (h.startsWith('Bearer ')) token = h.slice(7).trim();
  if (!token && url) token = url.searchParams.get('t') || '';
  if (!token) return null;
  const s = DB.sessions[token];
  if (!s) return null;
  if (s.exp < Date.now()) { delete DB.sessions[token]; save(); return null; }
  const u = DB.users.find(x => x.id === s.userId) || null;
  if (!u || u.disabled) return null;
  return u;
}

/* ---------------- 迷你 xlsx 生成 ---------------- */
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}
function zipFiles(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data, { level: 9 });
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cen, nameBuf]));
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdStart = offset;
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(cdStart, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, cdBuf, end]);
}
const xmlEsc = s => String(s == null ? '' : s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function colLetter(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/**
 * rows: 二维数组（第一行为表头）
 * widths: 列宽数组（字符数）
 */
function buildXlsx(rows, widths, sheetName = '隐患台账') {
  const cols = widths.map((w, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');

  let sheetRows = '';
  rows.forEach((row, r) => {
    const cells = row.map((v, c) => {
      const ref = colLetter(c + 1) + (r + 1);
      const style = r === 0 ? ' s="1"' : ' s="2"';
      const str = xmlEsc(v);
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${str}</t></is></c>`;
    }).join('');
    sheetRows += `<row r="${r + 1}" customHeight="1" ht="${r === 0 ? 24 : 20}">${cells}</row>`;
  });

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colLetter(rows[0].length)}${rows.length}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${cols}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${colLetter(rows[0].length)}${rows.length}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`;

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="10"/><name val="宋体"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="宋体"/></font><font><sz val="10"/><name val="宋体"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0E5C4A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFCEC8"/></left><right style="thin"><color rgb="FFBFCEC8"/></right><top style="thin"><color rgb="FFBFCEC8"/></top><bottom style="thin"><color rgb="FFBFCEC8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

  return zipFiles([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes) },
    { name: '_rels/.rels', data: Buffer.from(rels) },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRels) },
    { name: 'xl/styles.xml', data: Buffer.from(styles) },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet) },
  ]);
}

const LEVELS = ['一般', '较大', '重大'];
function fmtTime(iso) {
  const d = new Date(iso);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function statusText(h) {
  return h.status === 'done' ? '已销号' : h.status === 'reviewing' ? '待审核' : '待整改';
}
function rectifyDue(r) {
  if (!r || r.mode !== 'progress') return null;
  if (r.dueAt) return r.dueAt;
  if (r.at) return new Date(new Date(r.at).getTime() + (Number(r.days) || 0) * 86400000).toISOString();
  return null;
}
function overdueDays(h, nowMs = Date.now()) {
  if (!h || h.status !== 'open' || !h.rectify || h.rectify.mode !== 'progress') return 0;
  const due = rectifyDue(h.rectify);
  if (!due) return 0;
  const diff = nowMs - new Date(due).getTime();
  return diff > 0 ? Math.ceil(diff / 86400000) : 0;
}
function rectifyLabel(r, h) {
  if (!r) return '—';
  if (r.mode === 'progress') {
    let s = `整改中：还需 ${r.days || '?'} 天`;
    const due = rectifyDue(r);
    if (due) {
      s += `（截止 ${fmtTime(due).slice(0, 10)}`;
      const od = h ? overdueDays(h) : 0;
      if (od) s += `，已逾期 ${od} 天`;
      s += '）';
    }
    return s + (r.note ? '：' + r.note : '');
  }
  const v = r.verdict === 'done' ? 'AI复核通过' : r.verdict === 'partial' ? 'AI认为部分整改' : r.verdict === 'no' ? 'AI认为未整改' : '待人工确认';
  const ar = r.adminReview;
  const st = ar
    ? (ar.status === 'approved' ? '管理员已审核通过' : ar.status === 'rejected' ? '管理员已退回' : '待管理员审核')
    : (r.manual ? '人工确认已整改' : v);
  const cm = (ar && ar.comment) || r.comment || '';
  return st + (cm ? '：' + cm : '');
}
// v27：五定通知单时限文字——口径与前端 app.js orderBadge 一致（北京时间自然日差）
function orderLimitText(h, today = bjYmd()) {
  if (!h || !h.order) return '—';
  if (h.status === 'done') return '已销号';
  const dl = String(h.order.deadline || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dl)) return '—';
  const end = Date.parse(dl + 'T00:00:00Z');
  const t0 = Date.parse(today + 'T00:00:00Z');
  if (!isFinite(end) || !isFinite(t0)) return '—';
  if (new Date(end).toISOString().slice(0, 10) !== dl) return '—';
  const dd = Math.round((end - t0) / 86400000);
  if (dd < 0) return `已逾期 ${-dd} 天`;
  if (dd === 0) return '今天到期';
  return `还剩 ${dd} 天`;
}
function ledgerRows(hazards, ownerNames) {
  const head = ['序号', '编号', '上报人', '上报时间', '地点 / 部位', '隐患描述', '隐患类型',
    '风险等级', '整改建议', '判定依据', '照片数', '状态', '整改复核',
    '五定通知单', '通知单责任人 / 期限', '整改资金 / 验收人', '通知单时限'];
  const rows = [head];
  hazards.forEach((h, i) => {
    rows.push([
      String(i + 1), h.code, ownerNames[h.userId] || h.reporterName || '—',
      fmtTime(h.createdAt), h.location || '—', h.desc || '—', h.type || '—',
      h.level || '一般', h.advice || '—', h.basis || '—',
      String((h.images || []).length), statusText(h),
      rectifyLabel(h.rectify, h) + (h.rectifyOwner ? '｜责任人：' + h.rectifyOwner : ''),
      h.order ? '已下发' : '未下发',
      h.order ? ((h.order.owner || '—') + ' / ' + (h.order.deadline || '—')) : '—',
      h.order ? ((h.order.fund || '—') + ' / ' + (h.order.acceptor || '—')) : '—',
      orderLimitText(h),
    ]);
  });
  return rows;
}
const LEDGER_WIDTHS = [6, 12, 12, 18, 26, 40, 14, 10, 36, 26, 8, 10, 34, 10, 22, 22, 14];

function pubImages(imgs) {
  return (imgs || []).map((im, i) => ({ idx: i, at: im.at, mime: im.mime || '' }));
}
function lawLineOf(r) {
  const head = `《${r.title}》${r.clause ? '（' + r.clause + '）' : ''}`;
  let t = String(r.text || '').replace(/\s*\n+\s*/g, ' ').trim();
  if (!t || /具体条款请|具体条款/.test(t)) return head;
  if (t.length > 96) t = t.slice(0, 96) + '…';
  return head + '：' + t;
}
function pubRefs(h) {
  return matchRefs(h.basis, h.refIds, h.type).map(r => ({
    id: r.id, cat: r.cat || '综合管理', title: r.title, code: r.code, clause: r.clause, text: r.text, penalty: r.penalty || '', url: r.url, site: r.site, law: lawLineOf(r), articles: r.articles || [],
  }));
}
function pubHazard(h) {
  const out = { ...h, images: pubImages(h.images) };
  if (out.rectify && Array.isArray(out.rectify.photos)) {
    out.rectify = { ...out.rectify, photos: out.rectify.photos.map((ph, i) => ({ idx: i, at: ph.at })) };
  }
  if (out.rectify && out.rectify.mode === 'progress') {
    out.rectify = { ...out.rectify, dueAt: rectifyDue(out.rectify) };
  }
  out.overdueDays = overdueDays(h);
  out.audios = Array.isArray(h.audios)
    ? h.audios.map((a, i) => ({ idx: i, at: a.at, mime: a.mime || '', dur: a.dur || 0, size: a.size || 0 }))
    : [];
  out.refs = pubRefs(h);
  return out;
}

/* ---------------- v38：一企一档（按被检查单位名称归档历史检查） ---------------- */
function entHazardsFor(me) {
  return me && me.role === 'admin' ? DB.hazards : DB.hazards.filter(h => h.userId === me.id);
}
function entUnitOf(h) {
  return String((h.inspection && h.inspection.unit) || h.unit || '').trim();
}
function entProfileOf(unit, list) {
  const hs = list.filter(h => entUnitOf(h) === unit).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!hs.length) return null;
  const ins = h => h.inspection || {};
  const pick = fn => { for (const h of hs) { const v = fn(h); if (v) return v; } return ''; };
  const open = hs.filter(h => h.status !== 'done' && h.status !== 'reviewing').length;
  const reviewing = hs.filter(h => h.status === 'reviewing').length;
  const done = hs.filter(h => h.status === 'done').length;
  const overdue = hs.filter(h => h.status !== 'done' && overdueDays(h) > 0).length;
  const penalty = hs.filter(h => (Array.isArray(h.cites) && h.cites.some(c => c && c.penalty)) || (pubRefs(h) || []).some(r => r && r.penalty)).length;
  return {
    unit,
    industry: pick(h => ins(h).industry || h.industry),
    address: pick(h => ins(h).address),
    place: pick(h => ins(h).place || h.location),
    legalName: pick(h => ins(h).legalName), legalJob: pick(h => ins(h).legalJob), legalPhone: pick(h => ins(h).legalPhone),
    siteName: pick(h => ins(h).siteName), siteJob: pick(h => ins(h).siteJob), sitePhone: pick(h => ins(h).sitePhone),
    lat: Number(pick(h => ins(h).lat)) || 0, lng: Number(pick(h => ins(h).lng)) || 0,
    checks: hs.length, open, reviewing, done, overdue, penalty,
    lastCheckAt: hs[0].createdAt || '',
    lastCheckDate: ins(hs[0]).checkDate || String(hs[0].createdAt || '').slice(0, 10),
    hazards: hs,
  };
}
function entBrief(p) { const o = { ...p }; delete o.hazards; return o; }
function entHistoryItem(h) {
  const ins = h.inspection || {};
  const pen = (Array.isArray(h.cites) && h.cites.some(c => c && c.penalty)) || (pubRefs(h) || []).some(r => r && r.penalty);
  return {
    id: h.id, code: h.code || '', createdAt: h.createdAt || '',
    checkDate: ins.checkDate || String(h.createdAt || '').slice(0, 10), checkTime: ins.checkTime || '',
    place: ins.place || h.location || '', desc: h.desc || '', level: h.level || '',
    status: h.status || 'open',
    statusText: h.status === 'done' ? '已销号' : h.status === 'reviewing' ? '待审核' : '待整改',
    overdueDays: h.status === 'done' ? 0 : overdueDays(h),
    penalty: Boolean(pen),
  };
}

function csvOf(rows) {
  const esc = v => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '\ufeff' + rows.map(r => r.map(esc).join(',')).join('\r\n');
}

/* ---------------- AI 识别 ---------------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const VISION_CHAIN = [...new Set([AI_VISION, 'glm-4v-flash', 'glm-4.1v-thinking-flash', 'glm-4.5v'])];

function parseAIJson(out) {
  const t = String(out || '').replace(/```json|```/gi, '').trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { /* 继续修复 */ }
  try { return JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}

function normBox(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  let [x1, y1, x2, y2] = raw.map(Number);
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  if (Math.max(x1, y1, x2, y2) <= 1.5) { x1 *= 1000; y1 *= 1000; x2 *= 1000; y2 *= 1000; }
  x1 = Math.max(0, Math.min(1000, Math.round(x1)));
  y1 = Math.max(0, Math.min(1000, Math.round(y1)));
  x2 = Math.max(0, Math.min(1000, Math.round(x2)));
  y2 = Math.max(0, Math.min(1000, Math.round(y2)));
  if (x2 - x1 < 25 || y2 - y1 < 25) return null;
  return [x1, y1, x2, y2];
}

async function visionChat(content, maxTokens = 900) {
  if (!AI_KEY) throw new Error('服务端还没有配置 AI Key');
  const deadline = Date.now() + 80 * 1000;
  let lastErr = null;
  for (const model of VISION_CHAIN) {
    if (Date.now() > deadline) break;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() > deadline) break;
      try {
        const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + AI_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content }],
            temperature: 0.2,
            max_tokens: maxTokens,
          }),
          signal: AbortSignal.timeout(45000),
        });
        const raw = await r.text();
        if (!r.ok) {
          const overloaded = r.status === 429 || /访问量过大|1305|429/.test(raw);
          lastErr = new Error(`模型 ${model} 返回 ${r.status}`);
          if (overloaded && attempt === 0) { await sleep(700); continue; }
          break;
        }
        const j = JSON.parse(raw);
        const msg = j.choices?.[0]?.message || {};
        const out = String(msg.content || '').trim();
        if (!out) { lastErr = new Error('模型没返回内容'); continue; }
        return { out, model };
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error('AI 暂时不可用');
}

async function deepseekVisionChat(content, maxTokens = 1600) {
  if (!DS_KEY) throw new Error('服务端还没有配置 DeepSeek Key');
  const deadline = Date.now() + 80 * 1000;
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (Date.now() > deadline) break;
    try {
      const r = await fetch(DS_BASE + '/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + DS_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: DS_VISION,
          messages: [{ role: 'user', content }],
          temperature: 0.2,
          max_tokens: maxTokens,
          reasoning_effort: 'none',
        }),
        signal: AbortSignal.timeout(60000),
      });
      const raw = await r.text();
      if (!r.ok) {
        lastErr = new Error(`DeepSeek 模型返回 ${r.status}`);
        if ((r.status === 429 || r.status >= 500) && attempt === 0) { await sleep(700); continue; }
        break;
      }
      const j = JSON.parse(raw);
      const msg = j.choices?.[0]?.message || {};
      const out = String(msg.content || '').trim();
      if (!out) { lastErr = new Error('DeepSeek 没返回内容'); continue; }
      return { out, model: DS_VISION };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('DeepSeek 视觉暂时不可用');
}

function normalizeAIResult(obj, model) {
  const TYPES = ['电气', '消防', '机械', '高处作业', '受限空间', '化学品', '劳保用品', '标识缺失', '其他'];
  const typeRaw = String(obj.type || '其他').slice(0, 20);
  const type = TYPES.find(x => typeRaw.includes(x) || (x === '高处作业' && /高处|高空/.test(typeRaw))) || '其他';

  let refIds = [];
  const rawRefs = [].concat(obj.refIds || [], obj.refs || [], typeof obj.basis === 'string' ? [obj.basis] : []);
  for (const v of rawRefs) {
    const sv = String(v || '').trim();
    const r = REFS.find(x => x.id === sv) || REFS.find(x => x.id === sv.toLowerCase()) ||
      (sv && !/^gb/i.test(sv) && sv.length > 4 ? REFS.find(x => sv.includes(x.title) || x.keywords.some(k => k.length > 3 && sv.includes(k))) : null);
    if (r && !refIds.includes(r.id)) refIds.push(r.id);
  }
  if (!refIds.length) refIds = matchRefs(obj.basis || '', [], type).map(r => r.id);
  const picked = refIds.map(id => REFS.find(r => r.id === id)).filter(Boolean);
  const objBasis = String(obj.basis || '').trim();
  const basisFromRefs = picked.map(r => r.code.split('（')[0].trim()).join('；');
  const basis = (/^r_/.test(objBasis) ? basisFromRefs : (objBasis || basisFromRefs)).slice(0, 160) || basisFromRefs;

  const problems = [];
  if (Array.isArray(obj.problems)) {
    for (const p0 of obj.problems.slice(0, 4)) {
      if (!p0) continue;
      const name = String(p0.name || p0.label || '').trim().slice(0, 30);
      let img = Number.isFinite(Number(p0.img)) ? Number(p0.img) : 0;
      if (img < 0 || img >= 6) img = 0;
      const box = normBox(p0.box || p0.bbox);
      if (!name && !box) continue;
      problems.push({ name: name || '疑似隐患', img, box });
    }
  }
  const suspectRaw = obj.suspect;
  const suspect = suspectRaw === true || /^(true|1|是|疑似|yes|y)$/i.test(String(suspectRaw == null ? '' : suspectRaw).trim()) ||
    (typeof suspectRaw === 'string' && /疑似违规|涉嫌违规|违规/.test(suspectRaw));
  const suspectNote = suspect ? String(obj.suspectNote || obj.suspectReason || '').trim().slice(0, 60) : '';
  const descOut = String(obj.desc || '').slice(0, 120);
  const noHz = /未发现|没有发现|无明显|暂无|未看到/.test(descOut);
  const cites = noHz ? [] : resolveCites(obj.cites);
  if (noHz) { refIds = []; }
  return {
    desc: descOut,
    cites,
    type,
    level: LEVELS.includes(obj.level) ? obj.level : '一般',
    advice: String(obj.advice || '').slice(0, 160),
    basis,
    refIds,
    problems,
    suspect,
    suspectNote,
    guide: String(obj.guide || '').slice(0, 80),
    model,
  };
}

function mergeAIResults(z, d) {
  const noHazard = s => /未发现|没有发现|无明显|暂无|未看到/.test(s || '');
  const levelRank = { '一般': 1, '较大': 2, '重大': 3 };
  let type = z.type === d.type ? z.type : ((z.type === '其他' ? 0 : 1) >= (d.type === '其他' ? 0 : 1) ? z.type : d.type);
  let level = (levelRank[d.level] || 1) > (levelRank[z.level] || 1) ? d.level : z.level;
  let desc = (z.desc || '').length >= (d.desc || '').length ? z.desc : d.desc;
  let advice = (z.advice || '').length >= (d.advice || '').length ? z.advice : d.advice;
  let basis = z.basis || d.basis;
  if (noHazard(z.desc) && !noHazard(d.desc)) { type = d.type; level = d.level; desc = d.desc; advice = d.advice; basis = d.basis; }
  else if (noHazard(d.desc) && !noHazard(z.desc)) { type = z.type; level = z.level; desc = z.desc; advice = z.advice; basis = z.basis; }
  const refIds = [...new Set([...(z.refIds || []), ...(d.refIds || [])])].slice(0, 3);
  const iou = (a, b) => {
    if (!a || !b) return 0;
    const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
    const iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const inter = ix * iy;
    const ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
    return ua > 0 ? inter / ua : 0;
  };
  const problems = [];
  for (const p of [...(z.problems || []), ...(d.problems || [])]) {
    const dup = problems.find(q =>
      (p.name && q.name && (p.name.includes(q.name) || q.name.includes(p.name))) ||
      (p.box && q.box && iou(p.box, q.box) > 0.35));
    if (!dup) problems.push({ ...p });
    else if (!dup.box && p.box) dup.box = p.box;
  }
  const suspect = Boolean(z.suspect || d.suspect);
  const suspectNote = (z.suspect && z.suspectNote) || (d.suspect && d.suspectNote) || '';
  const cites = [];
  const noHz = noHazard(desc);
  if (!noHz) {
    for (const c of [...(z.cites || []), ...(d.cites || [])]) {
      if (!cites.some(x => x.refId === c.refId && simplifyArt(x.article) === simplifyArt(c.article))) cites.push(c);
    }
  }
  return {
    desc, type, level, advice, basis, refIds, cites: cites.slice(0, 4),
    problems: problems.slice(0, 4),
    suspect,
    suspectNote: suspect ? suspectNote : '',
    guide: z.guide || d.guide || '',
    model: `${z.model} + ${d.model}`,
  };
}

/* v19：从「本单位历史隐患库」里挑出与本次现场描述最相关的几条，作为 AI 识别的描述口径参考。
   普通用户只看自己的记录；管理员可参考全体记录。只读，不改动任何数据。 */
function pickHistoryForAI(me, hintText, excludeId) {
  try {
    const pool = (DB.hazards || []).filter(h => h && h.id !== excludeId && (me.role === 'admin' ? true : h.userId === me.id));
    if (!pool.length) return [];
    const hint = String(hintText || '').trim();
    const clean = hint.replace(/\s+/g, '');
    const grams = new Set();
    for (let i = 0; i < clean.length - 1; i++) grams.add(clean.slice(i, i + 2));
    const words = ['消防', '电气', '机械', '高处', '受限空间', '化学品', '劳保', '标识', '通道', '配电', '灭火器', '电线', '充电', '压力', '气瓶', '防护', '栏杆', '洞口', '动火', '临时用电', '应急', '安全出口', '锂电池'];
    const scored = pool.map(h => {
      const text = [h.location, h.desc, h.type, h.basis, h.advice, (h.problems || []).map(p => p && p.name).join(' ')].join(' ');
      let score = 0;
      for (const g of grams) { if (g.length === 2 && !/[，。、；：\s]/.test(g) && text.includes(g)) score += 2; }
      for (const w of words) { if (hint.includes(w) && text.includes(w)) score += 3; }
      if (h.status === 'done') score += 1;
      return { h, score };
    });
    scored.sort((a, b) => (b.score - a.score) || String(b.h.createdAt).localeCompare(String(a.h.createdAt)));
    const picked = scored.filter(x => x.score > 0).slice(0, 5).map(x => x.h);
    if (picked.length < 2) {
      const recent = pool.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 3);
      for (const r of recent) { if (!picked.includes(r)) picked.push(r); }
    }
    return picked.slice(0, 5).map(h => ({
      id: h.id, type: h.type || '其他', level: h.level || '一般', location: h.location || '',
      desc: String(h.desc || '').slice(0, 70), basis: String(h.basis || '').slice(0, 60), advice: String(h.advice || '').slice(0, 60),
    }));
  } catch { return []; }
}

/* v30：从上面挑出的历史同类隐患里，再取 1~4 条带照片的（v34 由 2 张提升到 4 张），把真实照片读成 dataURL 随识别一起发给 AI，
   作为「隐患库参考照片」比对用（只读，不改任何数据；图片过大或文件缺失就跳过）。 */
function pickHistoryImagesForAI(hist) {
  try {
    const out = [];
    for (const h of (Array.isArray(hist) ? hist : [])) {
      if (out.length >= 4) break;
      const rec = (DB.hazards || []).find(x => x && x.id === h.id);
      if (!rec || !Array.isArray(rec.images) || !rec.images.length) continue;
      const im = rec.images[0] || {};
      const dir = path.join(UPLOADS, rec.userId);
      const tries = [];
      if (im.aiFile) tries.push({ f: path.join(dir, im.aiFile), mime: 'image/jpeg' });
      if (im.file) tries.push({ f: path.join(dir, im.file), mime: im.mime || (im.file.endsWith('.png') ? 'image/png' : im.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg') });
      for (const tr of tries) {
        try {
          if (!fs.existsSync(tr.f)) continue;
          if (fs.statSync(tr.f).size > 400 * 1024) continue;
          const b64 = fs.readFileSync(tr.f).toString('base64');
          if (b64.length > 560000) continue;
          out.push({ id: rec.id, type: rec.type || '其他', desc: String(rec.desc || '').slice(0, 40), dataUrl: `data:${tr.mime};base64,${b64}` });
          break;
        } catch { /* 单张读取失败不影响识别 */ }
      }
    }
    return out;
  } catch { return []; }
}

async function analyzeWithAI(images, hint, focuses, history, refImgs) {
  const hist = (Array.isArray(history) ? history : []).slice(0, 5);
  const histText = hist.length
    ? '\n【本单位以往同类隐患记录（只用来统一隐患描述的口径和用词；照片里没有的绝对不能照抄，也不要把历史记录当成当前照片的结论）】\n'
      + hist.map((h, i) => `历史${i + 1}｜${h.type}｜${h.level}${h.location ? '｜' + h.location : ''}：${h.desc}${h.basis ? '（依据：' + h.basis + '）' : ''}${h.advice ? '｜整改：' + h.advice : ''}`).join('\n')
    : '';
  const imgs = (Array.isArray(images) ? images : [images])
    .filter(x => /^data:image\//.test(String(x))).slice(0, 6);
  if (!imgs.length) throw new Error('缺少图片');
  const frefs = (Array.isArray(refImgs) ? refImgs : []).filter(r => r && /^data:image\//.test(String(r.dataUrl || ''))).slice(0, 4);
  const refText = frefs.length
    ? `\n【隐患库参考照片】另附 ${frefs.length} 张本单位隐患库里「历史同类隐患」的真实照片，排在第 ${imgs.length + 1}~${imgs.length + frefs.length} 张（只在本次 ${imgs.length} 张现场照片之后）：` + frefs.map((r, i) => `参考${i + 1}（第${imgs.length + i + 1}张）｜${r.type}：${r.desc}`).join('；')
      + `。它们只用来帮你比对这类隐患的典型样子、统一描述口径：参考照片不是本次现场，绝不能把参考照片里的东西写成本次隐患，也不能把参考照片里的问题点写进结果；problems 的 img 和 box 只能指向第 1~${imgs.length} 张现场照片。`
    : '';

  let focusText = '';
  const fp = (Array.isArray(focuses) ? focuses : []).filter(f => f && Array.isArray(f.box) && f.box.length === 4).slice(0, 4);
  if (fp.length) {
    focusText = '\n【用户标注的重点区域】' + fp.map(f => {
      const [x, y, w, h] = f.box.map(Number);
      return `第 ${Number(f.img || 0) + 1} 张照片上，用户用框标出了重点区域：左起 ${Math.round(x * 100)}%、上起 ${Math.round(y * 100)}%、宽 ${Math.round(w * 100)}%、高 ${Math.round(h * 100)}%`;
    }).join('；') + '。请对框出的区域加大注意力仔细看；但必须同样完整检查每一张照片的全部区域（包括边框、角落、背景），不能只看框内，框外发现的隐患同样要列出来。';
  }

  const prompt = `你是应急管理部门的执法检查专家，负责从现场照片里认定安全隐患并给出法律依据。请仔细看前 ${imgs.length} 张同一处的现场照片（不同角度），${hint ? '现场人员补充说明：' + hint + '。' : ''}${focusText}
【准确率第一，请严格遵守】
1. 只写照片里能明确看到、拍得清楚的东西；看不清、被遮挡、靠猜的一律不写。宁可少报，绝不编造。照片里确实没有隐患就直说没有。
2. 每个问题都要给出具体、可读的问题描述（problems[].name），直接写看到了什么（如"配电箱门敞开带电"、"灭火器被货物遮挡"），不要写"问题1""问题2"，并与框的位置一一对应。
3. 法律条文只能从下面的【条文摘录库】里挑：refId 和 article 必须原样照抄库里的 id 和条号，而且该条文内容必须直接对应照片里的问题。对不上就不要写 cites（宁可空着，也绝不乱套法条、绝不编条号或条文）。cites 最多 3 条。
4. 拿不准是否违法的，suspect 写 false，不要硬凑法条。
只输出一个 JSON 对象，不要任何解释文字：
{"desc":"隐患具体描述，40字以内，写清部位和问题","type":"隐患类型，取其一：电气/消防/机械/高处作业/受限空间/化学品/劳保用品/标识缺失/其他","level":"一般 或 较大 或 重大","advice":"整改建议，40字以内，可执行","basis":"简短依据标准号，如 GB 30871-2022，不确定就留空","refIds":["从下面依据库中选最相关的 0-2 个 id"],"cites":[{"refId":"从条文摘录库选 id，对不上就给空数组","article":"条号原样照抄"}],"problems":[{"name":"具体问题（10~18字），如 配电箱门敞开带电","img":0,"box":[x1,y1,x2,y2]}],"suspect":true 或 false（是否疑似违反法律法规、标准，需引用法条才能定性的写 true）,"suspectNote":"疑似违规的一句话理由，20字以内（不涉疑就留空）","guide":"引导用户下一步靠近哪处再拍细节或补充什么描述，40字以内"}
坐标规则：box 用 0-1000 的整数，[x1,y1] 是左上角、[x2,y2] 是右下角，(0,0) 是照片左上角，(1000,1000) 是右下角；框要包住该隐患所在的设备或部位。img 是问题所在的照片序号（0 表示第一张），box 坐标相对那张照片。problems 最多 4 个，按严重程度排序。框要画得准，宁小勿大，不要框整张图。
可选判定依据库（refIds 只能从下列 id 里选）：
${REF_BRIEF}

【条文摘录库（cites 只能从这里挑 refId + article，条号原样照抄；对不上就不要写 cites）】
${ARTICLE_BRIEF}

照片里确实没有隐患时：desc 写"照片未发现明显隐患"，problems 写空数组，refIds 写空数组，cites 写空数组。看不清的地方直说，不要编造。`;

  const content = [...imgs.map(u => ({ type: 'image_url', image_url: { url: u } })), ...frefs.map(r => ({ type: 'image_url', image_url: { url: r.dataUrl } }))];
  content.push({ type: 'text', text: prompt });

  const jobs = [];
  const pushJob = (engine, fn) => {
    jobs.push(Promise.resolve().then(fn).then(({ out, model }) => {
      const obj = parseAIJson(out);
      if (!obj) throw new Error('返回格式不是 JSON');
      return { engine, model, data: normalizeAIResult(obj, model) };
    }).catch(err => ({ engine, error: (err && err.message) ? err.message : '调用失败' })));
  };
  if (AI_KEY && VISION_MODE !== 'deepseek') pushJob('zhipu', () => visionChat(content, 1400));
  if (DS_KEY && VISION_MODE !== 'zhipu') pushJob('deepseek', () => deepseekVisionChat(content, 1600));
  if (!jobs.length) throw new Error('服务端还没有配置视觉模型 Key');

  const results = await Promise.all(jobs);
  const ok = results.filter(r => r.data);
  const engines = results.map(r => r.data
    ? { engine: r.engine, model: r.data.model, ok: true, desc: r.data.desc, type: r.data.type, level: r.data.level, problems: r.data.problems.length }
    : { engine: r.engine, ok: false, error: r.error || '调用失败' });
  if (!ok.length) {
    const errs = results.map(r => r.error).filter(Boolean).join('；');
    throw new Error(('AI 暂时不可用：' + errs).slice(0, 200));
  }
  const zr = ok.find(r => r.engine === 'zhipu');
  const dr = ok.find(r => r.engine === 'deepseek');
  if (zr && dr) {
    return withLawRefs({ ...mergeAIResults(zr.data, dr.data), visionMode: 'dual', engines, historyUsed: hist.length, historyRefs: hist.map(h => ({ id: h.id, type: h.type, level: h.level, location: h.location, desc: h.desc })), historyImgUsed: frefs.length, historyImgRefs: frefs.map(r => ({ id: r.id, type: r.type, desc: r.desc })) });
  }
  const one = ok[0];
  return withLawRefs({ ...one.data, visionMode: one.engine, engines, historyUsed: hist.length, historyRefs: hist.map(h => ({ id: h.id, type: h.type, level: h.level, location: h.location, desc: h.desc })), historyImgUsed: frefs.length, historyImgRefs: frefs.map(r => ({ id: r.id, type: r.type, desc: r.desc })) });
}
function withLawRefs(result) {
  const rr = pubRefs({ basis: result.basis, refIds: result.refIds, type: result.type });
  const cites = Array.isArray(result.cites) ? result.cites : [];
  const citeLawText = cites.map(c => `《${c.law}》${c.article}`).join('、');
  return { ...result, cites, refs: rr, lawText: citeLawText || rr.map(x => x.law).join(' ') };
}

/* 整改后 AI 复核：智谱 + DeepSeek 双模型对比整改前照片与整改后证据照片 */
async function verifyRectifyWithAI(beforeImgs, afterImgs, hazard) {
  const before = (beforeImgs || []).filter(x => /^data:image\//.test(String(x))).slice(0, 2);
  const after = (afterImgs || []).filter(x => /^data:image\//.test(String(x))).slice(0, 3);
  if (!after.length) return { verdict: 'unknown', comment: '没有整改后的证据照片', model: '', engines: [] };
  const useZ = Boolean(AI_KEY), useD = Boolean(DS_KEY);
  if (!useZ && !useD) return { verdict: 'unknown', comment: '服务端未配置 AI，无法自动复核，请人工确认', model: '', engines: [] };
  const prompt = `你是安全生产隐患整改复核员。接下来共有 ${before.length + after.length} 张照片：前 ${before.length} 张是【整改前】的原隐患照片，后 ${after.length} 张是【整改后】现场提交的证据照片。
原隐患信息：描述「${hazard.desc || ''}」；类型「${hazard.type || ''}」；等级「${hazard.level || ''}」；原整改建议「${hazard.advice || ''}」。
请对比整改前后的照片，判断这个隐患是否已经真正整改消除（比如门已关好、防护已装、杂物已清理、标识已补齐等）。
只输出一个 JSON 对象，不要解释文字：{"verdict":"done 或 partial 或 no","comment":"复核意见，60字以内，说明在整改后照片里看到了什么"}
判断要实事求是：整改后照片看不清楚、角度不对或看不出变化，就选 partial 或 no，并在 comment 里说明需要补拍什么。`;
  const content = [
    ...before.map(u => ({ type: 'image_url', image_url: { url: u } })),
    ...after.map(u => ({ type: 'image_url', image_url: { url: u } })),
    { type: 'text', text: prompt },
  ];
  const jobs = [];
  if (useZ) jobs.push(Promise.resolve().then(() => visionChat(content, 500)).then(({ out, model }) => ({ engine: 'zhipu', model, out })).catch(e => ({ engine: 'zhipu', error: (e && e.message) || '调用失败' })));
  if (useD) jobs.push(Promise.resolve().then(() => deepseekVisionChat(content, 800)).then(({ out, model }) => ({ engine: 'deepseek', model, out })).catch(e => ({ engine: 'deepseek', error: (e && e.message) || '调用失败' })));
  const results = await Promise.all(jobs);
  const parsed = results.map(r => {
    if (r.error) return { engine: r.engine, ok: false, error: r.error };
    const obj = parseAIJson(r.out) || {};
    const verdict = ['done', 'partial', 'no'].includes(obj.verdict) ? obj.verdict : 'partial';
    const comment = String(obj.comment || '').slice(0, 140) || 'AI 未给出具体意见，请人工核实';
    return { engine: r.engine, model: r.model, ok: true, verdict, comment };
  });
  const ok = parsed.filter(x => x.ok);
  const engines = parsed.map(x => x.ok ? { engine: x.engine, model: x.model, ok: true, verdict: x.verdict } : { engine: x.engine, ok: false, error: x.error });
  if (!ok.length) {
    const errs = parsed.map(x => x.error).filter(Boolean).join('；');
    return { verdict: 'unknown', comment: 'AI 复核暂时不可用：' + (errs || '超时'), model: '', engines };
  }
  let verdict;
  if (ok.length === 1) verdict = ok[0].verdict;
  else {
    const vs = ok.map(x => x.verdict);
    verdict = vs.includes('no') ? 'no' : vs.every(v => v === 'done') ? 'done' : 'partial';
  }
  const comment = ok.length > 1
    ? ok.map(x => `${x.engine === 'zhipu' ? '智谱' : 'DeepSeek'}：${x.comment}`).join('；').slice(0, 300)
    : ok[0].comment;
  const model = ok.map(x => x.model).filter(Boolean).join(' + ');
  return { verdict, comment, model, engines };
}

async function replyWithTextModel(category, text, nickname) {
  if (!AI_KEY) return '';
  const prompt = `你是「安巡智检」隐患排查小程序的客服助手。小程序用法：
1）登录：只填昵称，密码可留空，不需要手机号；注册后每人有一个 6 位「同事ID」；2）拍照页：拍照或相册多选，同一处最多 6 张，点「AI 帮我写」会自动填好描述、类型、等级、整改建议（智谱 + DeepSeek 双重识别），检查后点「提交到我的台账」；3）同事：新用户没有同事，要先把「我的」页里的同事ID发给对方，或输入对方ID发起申请，对方同意后双方才算同事；4）记录页：只看得到自己的记录，可以保存 Excel、分享到微信/QQ；只有同事之间才能「发送给同事」；5）收件箱页：看同事发来的记录并下载 Excel；6）我的页：同事ID、添加同事、常见问题、意见箱、切换账户。
${nickname} 提交了一条反馈（分类：${category}）：\n${text}\n请用不超过 90 字的中文回复：如果是问题就按上面的真实用法直接解答；如果是建议或批评，就感谢并说明已转给创始人在后台查看。只输出回答正文，不要编造功能、版本号或承诺时间。`;
  const chain = [...new Set([AI_TEXT, 'glm-4.7-flash', 'glm-4-flash'])];
  for (const m of chain) {
    try {
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + AI_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: m,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.4, max_tokens: 400,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) continue;
      const j = JSON.parse(await r.text());
      const out = String(j.choices?.[0]?.message?.content || '').trim();
      if (out) return out.slice(0, 300);
    } catch { /* 换下一个模型 */ }
  }
  return '';
}

/* ---------------- 整改提交（登录用户 / 分享链接访客 共用） ---------------- */
function saveRectifyPhotos(dir, h, imgs, aiImgs) {
  if (h.rectify && Array.isArray(h.rectify.photos)) {
    h.rectify.photos.forEach(ph => [ph.file, ph.aiFile].filter(Boolean).forEach(n => {
      try { fs.unlinkSync(path.join(dir, n)); } catch { /* 忽略 */ }
    }));
  }
  const photos = [], afterAi = [];
  imgs.forEach((dataUrl, i) => {
    const m = /^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
    if (!m) return;
    const sub = m[1].toLowerCase();
    const ext = sub === 'png' ? 'png' : sub === 'webp' ? 'webp' : sub === 'gif' ? 'gif' : 'jpg';
    const buf = Buffer.from(m[2], 'base64');
    const file = `${h.id}_r${i + 1}.${ext}`;
    fs.writeFileSync(path.join(dir, file), buf);
    const ph = { file, at: nowISO(), mime: sub === 'jpg' || sub === 'jpeg' ? 'image/jpeg' : 'image/' + sub, size: buf.length };
    const am = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s.exec(String(aiImgs[i] || ''));
    if (am) {
      const af = `${h.id}_r${i + 1}_ai.jpg`;
      fs.writeFileSync(path.join(dir, af), Buffer.from(am[1], 'base64'));
      ph.aiFile = af;
      afterAi.push(aiImgs[i]);
    }
    photos.push(ph);
  });
  return { photos, afterAi };
}

async function applyRectify(h, actor, b) {
  const mode = b.mode === 'progress' ? 'progress' : 'done';
  const dir = path.join(UPLOADS, h.userId);
  fs.mkdirSync(dir, { recursive: true });
  const imgs = (Array.isArray(b.images) ? b.images : []).filter(x => String(x).startsWith('data:image/')).slice(0, 3);
  const aiImgs = Array.isArray(b.aiImages) ? b.aiImages : [];
  const note = String(b.note || '').slice(0, 300);

  if (mode === 'progress') {
    const days = Math.max(0, Math.min(60, Math.round(Number(b.days) || 0)));
    if (!days) return { error: '「还需几天」要填 1~60 的数字', code: 400 };
    const photos = imgs.length ? saveRectifyPhotos(dir, h, imgs, aiImgs).photos : [];
    const dueAt = new Date(Date.now() + days * 86400000).toISOString();
    h.rectify = {
      mode: 'progress', days, dueAt, photos, note, at: nowISO(),
      byId: actor.id, byName: actor.nickname,
      verdict: '', comment: '', model: '', manual: false, adminReview: null,
    };
    h.status = 'open';
    h.doneAt = null;
    saveNow();
    return { rectify: { mode: 'progress', days, dueAt, verdict: '', comment: '' } };
  }

  if (!imgs.length) return { error: '整改完成至少拍一张整改后的证据照片', code: 400 };
  if (!imgs.some(x => /^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/.test(x))) {
    return { error: '照片格式读不出来，换一张 JPG / PNG', code: 400 };
  }
  const { photos, afterAi } = saveRectifyPhotos(dir, h, imgs, aiImgs);
  if (!photos.length) return { error: '照片格式读不出来，换一张 JPG / PNG', code: 400 };

  // 整改前的小图：优先用保存的原图小图，旧记录则用前端传来的 beforeAi
  const beforeAi = [];
  for (const im of (h.images || []).slice(0, 2)) {
    if (im.aiFile) {
      const f = path.join(dir, im.aiFile);
      if (fs.existsSync(f)) beforeAi.push('data:image/jpeg;base64,' + fs.readFileSync(f).toString('base64'));
    }
  }
  if (!beforeAi.length && typeof b.beforeAi === 'string' && /^data:image\//.test(b.beforeAi)) beforeAi.push(b.beforeAi);

  const vr = await verifyRectifyWithAI(beforeAi, afterAi, h);
  h.rectify = {
    mode: 'done', photos, note, at: nowISO(),
    byId: actor.id, byName: actor.nickname,
    verdict: vr.verdict, comment: vr.comment, model: vr.model || '', manual: false,
    engines: vr.engines || [],
    adminReview: { status: 'pending', byId: null, byName: null, at: null, comment: '' },
  };
  h.status = 'reviewing';
  h.doneAt = null;
  saveNow();
  return { rectify: { mode: 'done', verdict: vr.verdict, comment: vr.comment, model: vr.model || '', engines: vr.engines || [], manual: false, adminReview: 'pending' } };
}

/* ---------------- 静态文件 ---------------- */
const GZ_CACHE = new Map();   // v37b：按 mtime 失效——文件更新后立即返回新内容，不再一直吐旧缓存
function gzOf(file) {
  const mt = fs.statSync(file).mtimeMs;
  const hit = GZ_CACHE.get(file);
  if (hit && hit.mt === mt) return hit.buf;
  const buf = zlib.gzipSync(fs.readFileSync(file), { level: 9 });
  GZ_CACHE.set(file, { mt, buf });
  return buf;
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};

/* ---------------- 路由 ---------------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const p = decodeURIComponent(url.pathname);
  const method = req.method;

  // 静态
  if (method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/img/') && !p.startsWith('/img-link/') && !p.startsWith('/sign/') && !p.startsWith('/audio/')) {
    let rel = p === '/' ? '/index.html' : p;
    if (/^\/s\/[\w]+$/.test(p)) rel = '/share.html';
    if (/^\/doc\/[\w]+$/.test(p)) rel = '/doc.html';
    if (/^\/order\/[\w]+$/.test(p)) rel = '/order.html';
    if (/^\/law\/[\w]+$/.test(p)) rel = '/law.html';
    if (p === '/law') rel = '/law.html';
    const file = path.join(PUBLIC, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const canGz = /\.(html|js|css|svg|json|webmanifest)$/.test(ext) &&
        String(req.headers['accept-encoding'] || '').includes('gzip');
      if (canGz) {
        const body = gzOf(file);
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Encoding': 'gzip',
          'Content-Length': body.length,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=600',
        });
        return res.end(body);
      }
      res.writeHead(200, {
        'Content-Type': type,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=600',
      });
      return fs.createReadStream(file).pipe(res);
    }
  }

  /* ---- 注册 ---- */
  if (p === '/api/register' && method === 'POST') {
    const b = await readBody(req);
    const nickname = String(b.nickname || '').trim().slice(0, 16);
    const password = String(b.password || '').slice(0, 64);
    const role = b.role === 'supervisor' ? 'supervisor' : 'worker';
    const sector = normalizeSector(b.sector);
    if (nickname.length < 2) return json(res, 400, { error: '昵称至少 2 个字' });
    if (/[\/\\<>:"|?*]/.test(nickname)) return json(res, 400, { error: '昵称里有不能用的符号' });
    if (DB.users.some(u => u.nickname.toLowerCase() === nickname.toLowerCase())) {
      return json(res, 409, { error: '这个昵称已经有人用了，换一个' });
    }
    const user = {
      id: uid(), publicId: genPublicId(), nickname, role, sector,
      salt: rid(8), passHash: '', createdAt: nowISO(), disabled: false,
    };
    user.passHash = hashPass(password, user.salt);
    DB.users.push(user);
    const token = rid(24);
    DB.sessions[token] = { userId: user.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 };
    saveNow();
    return json(res, 200, { token, user: safeUser(user) });
  }

  /* ---- 登录 ---- */
  if (p === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const nickname = String(b.nickname || '').trim();
    const password = String(b.password || '');
    let user = DB.users.find(u => u.nickname.toLowerCase() === nickname.toLowerCase());
    if (!user) {
      // v36：登录页取消「新账户」入口——没见过的昵称直接自动注册并登录（身份=本次登录所选的 sector）
      const nn = nickname.slice(0, 16);
      if (nn.length < 2) return json(res, 400, { error: '昵称至少 2 个字' });
      if (/[\/\\<>:"|?*]/.test(nn)) return json(res, 400, { error: '昵称里有不能用的符号' });
      user = {
        id: uid(), publicId: genPublicId(), nickname: nn, role: 'worker', sector: normalizeSector(b.sector),
        salt: rid(8), passHash: '', createdAt: nowISO(), disabled: false,
      };
      user.passHash = hashPass(password.slice(0, 64), user.salt);
      DB.users.push(user);
      const tkNew = rid(24);
      DB.sessions[tkNew] = { userId: user.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 };
      saveNow();
      return json(res, 200, { token: tkNew, user: safeUser(user), autoRegistered: true });
    }
    if (user.disabled) return json(res, 403, { error: '这个账户已被管理员停用，请联系管理员' });
    // v35：登录时选了身份，就要和账号注册的身份一致（创始人/admin 不受限，方便预览三套首页）
    const wantSector = SECTOR_KEYS.includes(b.sector) ? b.sector : '';
    if (wantSector && user.role !== 'admin' && wantSector !== normalizeSector(user.sector)) {
      const real = normalizeSector(user.sector);
      return json(res, 403, { error: `这个账号是「${SECTOR_NAMES[real]}」身份，请选「${SECTOR_NAMES[real]}」再登录`, code: 'SECTOR_MISMATCH', sector: real });
    }
    if (user.passHash && hashPass(password, user.salt) !== user.passHash) {
      const approved = DB.passwordRequests.find(r => r.userId === user.id && r.status === 'approved');
      if (approved) return json(res, 403, { error: '创始人已同意你的重置申请，请点「忘记密码」，用申请码设置新密码', code: 'RESET_APPROVED' });
      return json(res, 401, { error: '密码不对；忘了可以点下面的「忘记密码」' });
    }
    const token = rid(24);
    DB.sessions[token] = { userId: user.id, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 };
    saveNow();
    return json(res, 200, { token, user: safeUser(user) });
  }

  /* ---- 忘记密码：用户提交申请 → 创始人同意 → 用户凭申请码设置新密码 ---- */
  if (p === '/api/password-reset/request' && method === 'POST') {
    const b = await readBody(req);
    const nickname = String(b.nickname || '').trim();
    const note = String(b.note || '').trim().slice(0, 200);
    if (!nickname) return json(res, 400, { error: '先填你的昵称' });
    const user = DB.users.find(u => u.nickname.toLowerCase() === nickname.toLowerCase());
    if (!user) return json(res, 404, { error: '没找到这个昵称' });
    if (user.disabled) return json(res, 403, { error: '这个账户已被停用，请联系创始人' });
    const active = DB.passwordRequests.find(r => r.userId === user.id && (r.status === 'pending' || r.status === 'approved'));
    if (active) {
      return json(res, 409, {
        error: active.status === 'approved'
          ? '创始人已经同意你的申请，请直接用当时的申请码设置新密码'
          : '已经有一条申请在等创始人同意，请用当时的申请码；忘了申请码就让创始人直接重置',
      });
    }
    let code = '';
    do { code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }
    while (DB.passwordRequests.some(r => r.userId === user.id && r.code === code && (r.status === 'pending' || r.status === 'approved')));
    const rec = {
      id: 'p' + rid(6), userId: user.id, nickname: user.nickname, note, code,
      status: 'pending', createdAt: nowISO(), reviewedAt: null, usedAt: null,
    };
    DB.passwordRequests.push(rec);
    saveNow();
    return json(res, 200, { ok: true, request: safePassReq(rec, true) });
  }

  if (p === '/api/password-reset/status' && method === 'GET') {
    const nickname = String(url.searchParams.get('nickname') || '').trim();
    if (!nickname) return json(res, 400, { error: '先填你的昵称' });
    const user = DB.users.find(u => u.nickname.toLowerCase() === nickname.toLowerCase());
    if (!user) return json(res, 404, { error: '没找到这个昵称' });
    const rec = DB.passwordRequests.filter(r => r.userId === user.id)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    return json(res, 200, {
      nickname: user.nickname,
      status: rec ? rec.status : 'none',
      createdAt: rec ? rec.createdAt : null,
      reviewedAt: rec ? rec.reviewedAt : null,
    });
  }

  if (p === '/api/password-reset/confirm' && method === 'POST') {
    const b = await readBody(req);
    const nickname = String(b.nickname || '').trim();
    const code = String(b.code || '').trim();
    const password = String(b.password || '');
    if (!nickname || !code) return json(res, 400, { error: '昵称和申请码都要填' });
    if (password.length < 4) return json(res, 400, { error: '新密码至少 4 位' });
    if (password.length > 64) return json(res, 400, { error: '密码太长了，最多 64 位' });
    const user = DB.users.find(u => u.nickname.toLowerCase() === nickname.toLowerCase());
    if (!user) return json(res, 404, { error: '没找到这个昵称' });
    if (user.disabled) return json(res, 403, { error: '这个账户已被停用，请联系创始人' });
    const rec = DB.passwordRequests.find(r => r.userId === user.id && r.status === 'approved' && r.code === code);
    if (!rec) {
      const pending = DB.passwordRequests.find(r => r.userId === user.id && r.status === 'pending');
      if (pending) return json(res, 403, { error: '创始人还没同意这条申请，或者申请码不对' });
      const rejected = DB.passwordRequests.some(r => r.userId === user.id && r.status === 'rejected');
      if (rejected) return json(res, 403, { error: '申请被拒绝了，请联系创始人或重新提交申请' });
      return json(res, 403, { error: '没有已同意的重置申请，请先点「发送重置申请」，等创始人同意后再来改密码' });
    }
    setUserPassword(user, password);
    rec.status = 'used'; rec.usedAt = nowISO();
    killUserSessions(user.id);
    saveNow();
    return json(res, 200, { ok: true, message: '密码已经改好了，请用新密码登录' });
  }

  /* ---- 云端识别代理：前端零配置，Key 只在服务端 ---- */
  if (p === '/v1/chat/completions' || p === '/v1/models') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    if (method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (p === '/v1/models') return json(res, 200, { data: [{ id: AI_VISION, object: 'model' }] });
    if (method !== 'POST') return json(res, 405, { error: '只支持 POST' });
    if (!AI_KEY) return json(res, 500, { error: '服务端还没配置识别 Key，请联系管理员' });
    let body;
    try { body = await readBody(req, 24 * 1024 * 1024); } catch (e) { return json(res, 413, { error: '图片太大，别超过 6 张' }); }
    if (!body.max_tokens) body.max_tokens = 800;
    // 模型排队时自动降级，保证用户点了就能出结果
    const chain = [...new Set([AI_VISION, 'glm-4v-flash', 'glm-4.5v'])];
    let upstream = null, raw = '', lastMsg = '';
    for (const m of chain) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          upstream = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + AI_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, model: m }),
            signal: AbortSignal.timeout(60000),
          });
          raw = await upstream.text();
        } catch (e) {
          raw = JSON.stringify({ error: { message: '网络超时：' + (e.message || '') } });
          upstream = { status: 504 };
        }
        let j = {}; try { j = JSON.parse(raw); } catch { }
        const overloaded = upstream.status === 429 || /访问量过大|1305|429/.test(raw);
        const okText = j.choices?.[0]?.message && String(j.choices[0].message.content || '').trim();
        if (okText) break;
        lastMsg = j.error?.message || ('模型返回 ' + upstream.status);
        if (overloaded && attempt === 0) { await new Promise(r => setTimeout(r, 600)); continue; }
        break;                                   // 换下一个模型
      }
      const jj = (() => { try { return JSON.parse(raw); } catch { return {}; } })();
      if (jj.choices?.[0]?.message && String(jj.choices[0].message.content || '').trim()) break;
    }
    let out = raw;
    try {                                        // 统一成 OpenAI 结构，前端不用改解析逻辑
      const j = JSON.parse(raw);
      if (j.error) out = JSON.stringify({ error: { message: j.error.message || '模型报错，' + upstream.status } });
      else {
        const text = j.choices?.[0]?.message?.content || '';
        out = JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }], usage: j.usage || null });
      }
    } catch { out = JSON.stringify({ error: { message: '模型返回异常（' + upstream.status + '）' } }); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
    return res.end(out);
  }

  if (p === '/api/health' && method === 'GET') {
    const modelLabel = VISION_MODE === 'zhipu'
      ? AI_VISION
      : VISION_MODE === 'deepseek'
        ? DS_VISION
        : [AI_KEY ? AI_VISION : '', DS_KEY ? DS_VISION : ''].filter(Boolean).join(' + ') + '（双重识别）';
    return json(res, 200, {
      ok: true, name: 'anxun-cloud', version: '43.0',
      users: DB.users.length, hazards: DB.hazards.length,
      ai: Boolean(AI_KEY || DS_KEY), model: modelLabel || AI_VISION,
      visionMode: VISION_MODE, zhipuModel: AI_VISION, deepseekModel: DS_VISION,
      time: nowISO(),
    });
  }

  /* ---- 公开的 Excel 分享链接（7 天有效，无需登录，方便发微信/QQ） ---- */
  const mExportShare = p.match(/^\/api\/export-share\/([\w]+)$/);
  if (mExportShare && method === 'GET') {
    const es = DB.exportShares.find(x => x.id === mExportShare[1]);
    if (!es || es.expiresAt < Date.now()) return text(res, 404, '分享链接已失效，请让发送人重新分享');
    const owner = DB.users.find(u => u.id === es.userId);
    if (!owner || owner.disabled) return text(res, 404, '分享链接已失效');
    const list = DB.hazards.filter(h => h.userId === es.userId && es.hazardIds.includes(h.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!list.length) return text(res, 404, '记录已被删除');
    const buf = buildXlsx(ledgerRows(list, { [owner.id]: owner.nickname }), LEDGER_WIDTHS);
    const fn = encodeURIComponent(`隐患台账_${owner.nickname}_${es.createdAt.slice(0, 10)}.xlsx`);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="ledger.xlsx"; filename*=UTF-8''${fn}`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    return res.end(buf);
  }

  /* ---- 公开的隐患分享链接（无需登录，手机点开即看；权限：view 仅查看 / rectify 可提交整改） ---- */
  const mLinkPage = p.match(/^\/api\/link\/([\w]+)$/);
  if (mLinkPage && method === 'GET') {
    const ls = (DB.linkShares || []).find(x => x.id === mLinkPage[1]);
    if (!ls) return json(res, 404, { error: '分享链接不存在或已失效' });
    if (ls.expiresAt && ls.expiresAt < Date.now()) return json(res, 410, { error: '分享链接已过期，请让分享人重新生成' });
    ls.views = (ls.views || 0) + 1;
    ls.lastViewAt = nowISO();
    save();
    const hazards = ls.hazardIds.map(id => DB.hazards.find(h => h.id === id)).filter(Boolean).map(h => {
      const o = pubHazard(h);
      delete o.userId;
      return o;
    });
    if (!hazards.length) return json(res, 404, { error: '记录已被删除' });
    return json(res, 200, {
      share: { id: ls.id, perm: ls.perm === 'rectify' ? 'rectify' : 'view', createdByName: ls.createdByName || '', createdAt: ls.createdAt },
      hazards,
    });
  }

  const mLinkImg = p.match(/^\/img-link\/([\w]+)\/(?:(r)\/)?([\w]+)\/(\d+)$/);
  if (mLinkImg && method === 'GET') {
    const ls = (DB.linkShares || []).find(x => x.id === mLinkImg[1]);
    if (!ls || (ls.expiresAt && ls.expiresAt < Date.now())) return text(res, 404, '链接已失效');
    if (!ls.hazardIds.includes(mLinkImg[3])) return text(res, 403, '无权查看');
    const h = DB.hazards.find(x => x.id === mLinkImg[3]);
    if (!h) return text(res, 404, '无此图');
    const im = mLinkImg[2] === 'r' ? (h.rectify && h.rectify.photos ? h.rectify.photos[Number(mLinkImg[4])] : null) : h.images[Number(mLinkImg[4])];
    if (!im) return text(res, 404, '无此图');
    const f = path.join(UPLOADS, h.userId, im.file);
    if (!fs.existsSync(f)) return text(res, 404, '文件丢失');
    const mime = im.mime || (im.file.endsWith('.png') ? 'image/png' : im.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    const stat = fs.statSync(f);
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Cache-Control': 'private, max-age=3600' });
    return fs.createReadStream(f).pipe(res);
  }

  const mLinkRect = p.match(/^\/api\/link\/([\w]+)\/hazard\/([\w]+)\/rectify$/);
  if (mLinkRect && method === 'POST') {
    const ls = (DB.linkShares || []).find(x => x.id === mLinkRect[1]);
    if (!ls || (ls.expiresAt && ls.expiresAt < Date.now())) return json(res, 404, { error: '分享链接已失效' });
    if (ls.perm !== 'rectify') return json(res, 403, { error: '分享者给的权限是「仅查看」，不能提交整改' });
    if (!ls.hazardIds.includes(mLinkRect[2])) return json(res, 403, { error: '这条隐患不在分享范围内' });
    const h = DB.hazards.find(x => x.id === mLinkRect[2]);
    if (!h) return json(res, 404, { error: '记录已被删除' });
    const b = await readBody(req, 150 * 1024 * 1024);
    const name = String(b.name || '').trim().slice(0, 20) || '网页整改人';
    const out = await applyRectify(h, { id: 'guest:' + ls.id, nickname: name }, b);
    if (out.error) return json(res, out.code || 400, { error: out.error });
    return json(res, 200, { ok: true, rectify: out.rectify, hazard: pubHazard(h) });
  }

  /* ---- 以下都要登录 ---- */
  const me = authUser(req, url);
  if (p.startsWith('/api/') && !me) return json(res, 401, { error: '请先登录' });
  if ((p.startsWith('/img/') || p.startsWith('/audio/') || p.startsWith('/sign/')) && !me) return text(res, 401, '请先登录');

  if (p === '/api/refs' && method === 'GET') {
    return json(res, 200, { refs: REFS.map(pubLaw), cats: LAW_CATS });
  }

  /* ---- v38：一企一档（企业档案）：搜索联想 + 历史检查 ---- */
  if (p === '/api/enterprises' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const lim = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 8));
    const groups = new Map();
    entHazardsFor(me).forEach(h => {
      const u = entUnitOf(h);
      if (!u) return;
      if (!groups.has(u)) groups.set(u, []);
      groups.get(u).push(h);
    });
    const items = [];
    groups.forEach((hs, unit) => {
      const p = entProfileOf(unit, hs);
      if (!p) return;
      if (q) {
        const hay = [p.unit, p.industry, p.address, p.place, p.legalName, p.siteName].join(' ').toLowerCase();
        if (!hay.includes(q)) return;
      }
      items.push(entBrief(p));
    });
    items.sort((a, b) => String(b.lastCheckAt).localeCompare(String(a.lastCheckAt)));
    return json(res, 200, { ok: true, total: items.length, items: items.slice(0, lim) });
  }
  if (p === '/api/enterprises/detail' && method === 'GET') {
    const unit = (url.searchParams.get('unit') || '').trim();
    if (!unit) return json(res, 400, { error: '缺少企业名称' });
    const p = entProfileOf(unit, entHazardsFor(me));
    if (!p) return json(res, 404, { error: '还没有这家企业的检查记录' });
    const history = p.hazards.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(entHistoryItem);
    return json(res, 200, { ok: true, profile: entBrief(p), history });
  }

  /* ---- v37：定位按钮 → 经纬度反查地址（有高德/百度 Key 用对应地图，没有就用 OpenStreetMap 兜底） ---- */
  if (p === '/api/geo/reverse' && method === 'GET') {
    const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json(res, 400, { error: '坐标不正确' });
    const out = { ok: false, lat, lng, provider: '', address: '', mapKey: Boolean(CFG.amapKey || CFG.baiduAk) };
    const getJson = u => new Promise((resolve, reject) => {
      const mod = u.startsWith('https') ? require('https') : require('http');
      const req2 = mod.get(u, { headers: { 'User-Agent': 'anxun-cloud/1.0', 'Accept': 'application/json' }, timeout: 8000 }, r2 => {
        let buf = ''; r2.setEncoding('utf8');
        r2.on('data', c => { buf += c; });
        r2.on('end', () => { try { resolve(JSON.parse(buf)); } catch (e2) { reject(e2); } });
      });
      req2.on('timeout', () => { req2.destroy(new Error('timeout')); });
      req2.on('error', reject);
    });
    try {
      if (CFG.amapKey) {
        const d = await getJson(`https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(CFG.amapKey)}&location=${lng.toFixed(6)},${lat.toFixed(6)}&extensions=base`);
        const rc = d && d.regeocode && d.regeocode.formatted_address;
        if (rc) { out.ok = true; out.provider = '高德地图'; out.address = typeof rc === 'string' ? rc : ''; }
      } else if (CFG.baiduAk) {
        const d = await getJson(`https://api.map.baidu.com/reverse_geocoding/v3/?ak=${encodeURIComponent(CFG.baiduAk)}&output=json&coordtype=wgs84ll&location=${lat.toFixed(6)},${lng.toFixed(6)}`);
        const a = d && d.result && d.result.formatted_address;
        if (a) { out.ok = true; out.provider = '百度地图'; out.address = String(a); }
      }
      if (!out.ok) {
        const d = await getJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&accept-language=zh-CN`);
        if (d && d.display_name) { out.ok = true; out.provider = 'OpenStreetMap'; out.address = String(d.display_name).slice(0, 120); }
      }
    } catch (e2) { out.error = String((e2 && e2.message) || e2).slice(0, 80); }
    return json(res, 200, out);
  }

  if (p === '/api/me' && method === 'GET') {
    const mine = DB.hazards.filter(h => h.userId === me.id);
    const inbox = DB.shares.filter(s => s.toUserId === me.id && !s.deletedByRecipient);
    return json(res, 200, {
      user: safeUser(me),
      stats: {
        hazards: mine.length,
        images: mine.reduce((a, h) => a + (h.images || []).length, 0),
        pending: mine.filter(h => h.status !== 'done').length,
        sent: DB.shares.filter(s => s.fromUserId === me.id).length,
        received: inbox.length,
        unread: inbox.filter(s => !s.readAt).length,
        colleagues: colleagueListOf(me.id).length,
        pendingColleagues: DB.colleagueRequests.filter(r => r.toId === me.id && r.status === 'pending').length,
      },
    });
  }

  /* ---- 同事：每人有 6 位同事ID；双向同意后才能互相发送隐患 ---- */
  if (p === '/api/colleagues' && method === 'GET') {
    const colleagues = colleagueListOf(me.id).map(u => ({
      ...u,
      hazardCount: DB.hazards.filter(h => h.userId === u.id).length,
    }));
    const incoming = DB.colleagueRequests
      .filter(r => r.toId === me.id && r.status === 'pending')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(r => ({ id: r.id, fromId: r.fromId, fromName: r.fromName, fromPublicId: (DB.users.find(u => u.id === r.fromId) || {}).publicId || '', createdAt: r.createdAt }));
    const outgoing = DB.colleagueRequests
      .filter(r => r.fromId === me.id && r.status === 'pending')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(r => ({ id: r.id, toId: r.toId, toName: r.toName, toPublicId: (DB.users.find(u => u.id === r.toId) || {}).publicId || '', createdAt: r.createdAt }));
    return json(res, 200, { myId: me.publicId, colleagues, incoming, outgoing });
  }

  if (p === '/api/colleagues/request' && method === 'POST') {
    const b = await readBody(req);
    const raw = String(b.publicId || b.code || b.id || '').trim().toUpperCase();
    if (!raw) return json(res, 400, { error: '请输入对方的同事ID' });
    const to = DB.users.find(u => (u.publicId || '').toUpperCase() === raw || u.id === raw);
    if (!to) return json(res, 404, { error: '没有找到这个同事ID，检查一下再试' });
    if (to.id === me.id) return json(res, 400, { error: '不能添加自己为同事' });
    if (to.disabled) return json(res, 400, { error: '这个账户已经停用' });
    if (areColleagues(me.id, to.id)) return json(res, 409, { error: '你们已经是同事了' });
    if (DB.colleagueRequests.some(r => r.status === 'pending' && r.fromId === me.id && r.toId === to.id)) {
      return json(res, 409, { error: '已经发过申请了，等对方同意' });
    }
    const rev = DB.colleagueRequests.find(r => r.status === 'pending' && r.fromId === to.id && r.toId === me.id);
    if (rev) {
      rev.status = 'accepted';
      rev.respondedAt = nowISO();
      saveNow();
      return json(res, 200, { ok: true, autoAccepted: true, message: '对方之前也申请过你，已自动成为同事', colleague: safeUser(to) });
    }
    const rec = {
      id: 'cq' + rid(6), fromId: me.id, fromName: me.nickname,
      toId: to.id, toName: to.nickname, status: 'pending',
      createdAt: nowISO(), respondedAt: null,
    };
    DB.colleagueRequests.push(rec);
    saveNow();
    return json(res, 200, { ok: true, message: '申请已发送，等对方同意后就能互发隐患记录了', request: rec });
  }

  if (p === '/api/colleagues/respond' && method === 'POST') {
    const b = await readBody(req);
    const rec = DB.colleagueRequests.find(r => r.id === b.requestId);
    if (!rec) return json(res, 404, { error: '这条申请不存在' });
    if (rec.toId !== me.id) return json(res, 403, { error: '只能处理发给你的申请' });
    if (rec.status !== 'pending') return json(res, 409, { error: '这条申请已经处理过了' });
    rec.status = b.accept ? 'accepted' : 'rejected';
    rec.respondedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, status: rec.status, message: rec.status === 'accepted' ? '已同意，你们现在是同事了' : '已拒绝这条申请' });
  }

  if (p === '/api/users' && method === 'GET') {
    const list = colleagueListOf(me.id).map(u => ({
      ...u, hazardCount: DB.hazards.filter(h => h.userId === u.id).length,
    }));
    return json(res, 200, { users: list });
  }

  /* ---- 意见箱：用户提问题 / 意见，AI 先答，创始人后台也能看到 ---- */
  if (p === '/api/feedback' && method === 'POST') {
    const b = await readBody(req);
    const text = String(b.text || '').trim().slice(0, 500);
    const category = String(b.category || '其他').slice(0, 12);
    if (text.length < 2) return json(res, 400, { error: '写两句再提交吧' });
    const fb = {
      id: 'f' + rid(6), userId: me.id, nickname: me.nickname, role: me.role,
      category, text, createdAt: nowISO(), readAt: null, handledAt: null, aiReply: '',
    };
    try { fb.aiReply = await replyWithTextModel(category, text, me.nickname); } catch { /* AI 失败不影响提交 */ }
    DB.feedback.push(fb);
    saveNow();
    return json(res, 200, { ok: true, feedback: fb });
  }

  if (p === '/api/feedback/mine' && method === 'GET') {
    const mine = DB.feedback.filter(f => f.userId === me.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
    return json(res, 200, { feedback: mine });
  }

  /* ---- 创始管理员后台（仅 role=admin） ---- */
  if (p.startsWith('/api/admin/')) {
    if (me.role !== 'admin') return json(res, 403, { error: '只有创始管理员能看' });

    if (p === '/api/admin/overview' && method === 'GET') {
      return json(res, 200, {
        users: DB.users.length,
        activeUsers: DB.users.filter(u => !u.disabled && u.role !== 'admin').length,
        hazards: DB.hazards.length,
        images: DB.hazards.reduce((a, h) => a + (h.images || []).length, 0),
        feedback: DB.feedback.length,
        unreadFeedback: DB.feedback.filter(f => !f.readAt).length,
        pendingResets: DB.passwordRequests.filter(r => r.status === 'pending').length,
        pendingReview: DB.hazards.filter(h => h.status === 'reviewing').length,
        overdue: DB.hazards.filter(h => overdueDays(h) > 0).length,
        // v28：五定整改通知单统计（已下发张数 / 其中已逾期张数，口径同台账导出 orderLimitText）
        orders: DB.hazards.filter(h => h.order).length,
        orderOverdue: DB.hazards.filter(h => h.order && orderLimitText(h).startsWith('已逾期')).length,
      });
    }

    if (p === '/api/admin/password-requests' && method === 'GET') {
      const order = { pending: 0, approved: 1, used: 2, rejected: 3 };
      const list = DB.passwordRequests.slice().sort((a, b) => {
        const d = (order[a.status] ?? 9) - (order[b.status] ?? 9);
        return d || String(b.createdAt).localeCompare(String(a.createdAt));
      }).map(r => safePassReq(r, true));
      return json(res, 200, { requests: list });
    }

    let mPr = p.match(/^\/api\/admin\/password-requests\/([\w]+)\/(approve|reject)$/);
    if (mPr && method === 'POST') {
      const rec = DB.passwordRequests.find(x => x.id === mPr[1]);
      if (!rec) return json(res, 404, { error: '这条申请不存在' });
      if (rec.status === 'used') return json(res, 400, { error: '这条申请已经用过并改好密码了' });
      if (mPr[2] === 'approve') {
        rec.status = 'approved';
        rec.reviewedAt = nowISO();
      } else {
        rec.status = 'rejected';
        rec.reviewedAt = nowISO();
      }
      saveNow();
      return json(res, 200, { ok: true, request: safePassReq(rec, true) });
    }

    if (p === '/api/admin/feedback' && method === 'GET') {
      const list = DB.feedback.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return json(res, 200, { feedback: list });
    }

    let mFb = p.match(/^\/api\/admin\/feedback\/([\w]+)\/(read|handled)$/);
    if (mFb && method === 'POST') {
      const f = DB.feedback.find(x => x.id === mFb[1]);
      if (!f) return json(res, 404, { error: '这条意见不存在' });
      if (mFb[2] === 'read') f.readAt = f.readAt || nowISO();
      else f.handledAt = f.handledAt ? null : nowISO();
      saveNow();
      return json(res, 200, { ok: true, feedback: f });
    }
    mFb = p.match(/^\/api\/admin\/feedback\/([\w]+)$/);
    if (mFb && method === 'DELETE') {
      const i = DB.feedback.findIndex(x => x.id === mFb[1]);
      if (i < 0) return json(res, 404, { error: '不存在' });
      DB.feedback.splice(i, 1);
      saveNow();
      return json(res, 200, { ok: true });
    }

    if (p === '/api/admin/users' && method === 'GET') {
      const list = DB.users.map(u => ({
        ...safeUser(u),
        hazardCount: DB.hazards.filter(h => h.userId === u.id).length,
      })).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return json(res, 200, { users: list });
    }

    const mSt = p.match(/^\/api\/admin\/users\/([\w]+)\/status$/);
    if (mSt && method === 'POST') {
      const b = await readBody(req);
      const u = DB.users.find(x => x.id === mSt[1]);
      if (!u) return json(res, 404, { error: '用户不存在' });
      if (u.role === 'admin') return json(res, 400, { error: '不能停用管理员自己' });
      u.disabled = Boolean(b.disabled);
      if (u.disabled) {
        killUserSessions(u.id);
      }
      saveNow();
      return json(res, 200, { user: safeUser(u) });
    }

    const mRp = p.match(/^\/api\/admin\/users\/([\w]+)\/reset-password$/);
    if (mRp && method === 'POST') {
      const b = await readBody(req);
      const u = DB.users.find(x => x.id === mRp[1]);
      if (!u) return json(res, 404, { error: '用户不存在' });
      if (u.role === 'admin') return json(res, 400, { error: '管理员密码不能在这里重置' });
      const password = String(b.password || '');
      if (password.length < 4) return json(res, 400, { error: '新密码至少 4 位' });
      if (password.length > 64) return json(res, 400, { error: '新密码最多 64 位' });
      setUserPassword(u, password);
      killUserSessions(u.id);
      let cleared = 0;
      for (const r of DB.passwordRequests) {
        if (r.userId === u.id && (r.status === 'pending' || r.status === 'approved')) {
          r.status = 'used'; r.usedAt = nowISO(); cleared++;
        }
      }
      saveNow();
      return json(res, 200, { ok: true, user: safeUser(u), clearedRequests: cleared });
    }

    const mImp = p.match(/^\/api\/admin\/users\/([\w]+)\/impersonate$/);
    if (mImp && method === 'POST') {
      const u = DB.users.find(x => x.id === mImp[1]);
      if (!u) return json(res, 404, { error: '用户不存在' });
      if (u.role === 'admin') return json(res, 400, { error: '不能接管管理员账号' });
      if (u.disabled) return json(res, 400, { error: '这个账户已停用，先启用再接管' });
      const token = rid(24);
      DB.sessions[token] = { userId: u.id, exp: Date.now() + 1000 * 60 * 60 * 2, viaAdmin: me.id };
      saveNow();
      return json(res, 200, { ok: true, token, user: safeUser(u), expiresAt: new Date(DB.sessions[token].exp).toISOString() });
    }

    if (p === '/api/admin/hazards' && method === 'GET') {
      const list = DB.hazards.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(pubHazard);
      return json(res, 200, { hazards: list });
    }

    return json(res, 404, { error: '接口不存在' });
  }

  /* ---- AI 识别（支持多张照片一起看） ---- */
  if (p === '/api/analyze' && method === 'POST') {
    const b = await readBody(req, 120 * 1024 * 1024);
    const imgs = Array.isArray(b.images) ? b.images : (b.image ? [b.image] : []);
    const clean = imgs.filter(s => String(s).startsWith('data:image/'));
    if (!clean.length) return json(res, 400, { error: '缺少图片' });
    try {
      const hist = pickHistoryForAI(me, [b.hint, b.location, b.desc].filter(Boolean).join(' '));
      const histImgs = pickHistoryImagesForAI(hist);
      const out = await analyzeWithAI(clean, b.hint, b.focuses, hist, histImgs);
      return json(res, 200, { ok: true, data: out });
    } catch (e) {
      return json(res, 200, { ok: false, error: e.message });
    }
  }

  /* ---- 新增隐患 ---- */
  if (p === '/api/hazards' && method === 'POST') {
    const b = await readBody(req, 150 * 1024 * 1024);
    const imgs = Array.isArray(b.images) ? b.images.filter(s => String(s).startsWith('data:image/')) : [];
    if (!imgs.length) return json(res, 400, { error: '至少拍一张照片' });
    const aiImgs = Array.isArray(b.aiImages) ? b.aiImages : [];
    const id = hid();
    const dir = path.join(UPLOADS, me.id);
    fs.mkdirSync(dir, { recursive: true });
    const images = [];
    imgs.slice(0, 9).forEach((dataUrl, i) => {
      const m = /^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
      if (!m) return;
      const sub = m[1].toLowerCase();
      const ext = sub === 'png' ? 'png' : sub === 'webp' ? 'webp' : sub === 'gif' ? 'gif' : 'jpg';
      const buf = Buffer.from(m[2], 'base64');
      const file = `${id}_${i + 1}.${ext}`;
      fs.writeFileSync(path.join(dir, file), buf);
      const im = { file, at: nowISO(), mime: sub === 'jpg' || sub === 'jpeg' ? 'image/jpeg' : 'image/' + sub, size: buf.length };
      const am = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s.exec(String(aiImgs[i] || ''));
      if (am) {
        const af = `${id}_${i + 1}_ai.jpg`;
        fs.writeFileSync(path.join(dir, af), Buffer.from(am[1], 'base64'));
        im.aiFile = af;
      }
      images.push(im);
    });
    if (!images.length) return json(res, 400, { error: '照片格式读不出来，换一张 JPG / PNG' });
    const audios = [];
    const audioDur = Array.isArray(b.audioDur) ? b.audioDur : [];
    (Array.isArray(b.audios) ? b.audios : []).slice(0, 3).forEach((dataUrl, i) => {
      const m = /^data:audio\/([a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(String(dataUrl || ''));
      if (!m) return;
      const sub = m[1].toLowerCase();
      const ext = /mpeg|mp3/.test(sub) ? 'mp3' : /mp4|m4a|aac/.test(sub) ? 'm4a' : /ogg/.test(sub) ? 'ogg' : /wav/.test(sub) ? 'wav' : 'webm';
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 8 * 1024 * 1024) return;
      const file = `${id}_a${i + 1}.${ext}`;
      fs.writeFileSync(path.join(dir, file), buf);
      audios.push({ file, at: nowISO(), mime: sub === 'mpeg' ? 'audio/mpeg' : 'audio/' + sub, size: buf.length, dur: Number(audioDur[i]) || 0 });
    });
    const refIds = (Array.isArray(b.refIds) ? b.refIds : []).filter(x => REFS.some(r => r.id === x)).slice(0, 3);
    // 人工确认后的问题点清单（AI 勾选保留的 + 人工补充的）
    const problems = (Array.isArray(b.problems) ? b.problems : []).slice(0, 8)
      .map(p => ({ name: String((p && p.name) || '').trim().slice(0, 40), manual: Boolean(p && p.manual) }))
      .filter(p => p.name);
    const cites = resolveCites(b.cites);
    const marks = normMarks(b.marks);
    const insp = normInspection(b.inspection || b.insp || {});
    const code = 'HZ' + bjYmd().replace(/-/g, '') + '-' +
      String(DB.hazards.length + 1).padStart(3, '0');
    // 疑似违规：AI 初判 + 现场人工确认（confirmed 确认违规 / cleared 不构成违规 / '' 待确认）
    const suspectVerdict = (b.suspectVerdict === 'confirmed' || b.suspectVerdict === 'cleared') ? b.suspectVerdict : '';
    const suspectNote = String(b.suspectNote || '').slice(0, 80);
    const violation = (suspectVerdict || suspectNote) ? { verdict: suspectVerdict, note: suspectNote, at: nowISO() } : null;
    const h = {
      id, code, userId: me.id, reporterName: me.nickname,
      createdAt: nowISO(),
      location: String(insp.place || b.location || '').slice(0, 60),
      desc: String(b.desc || '').slice(0, 600),
      aiHint: String(b.aiHint || '').trim().slice(0, 120),
      type: String(b.type || '其他').slice(0, 20),
      level: LEVELS.includes(b.level) ? b.level : '一般',
      advice: String(b.advice || '').slice(0, 400),
      basis: String(b.basis || '').slice(0, 200),
      refIds, cites, marks,
      rectifyOwner: String(b.rectifyOwner || '').slice(0, 30),
      unit: insp.unit || String(b.unit || '').slice(0, 60),
      industry: insp.industry || '',
      inspector: insp.inspectors || String(b.inspector || '').slice(0, 30) || me.nickname,
      inspection: insp,
      aiUsed: Boolean(b.aiUsed),
      problems,
      violation,
      status: 'open',
      images,
      audios,
      rectify: null,
    };
    DB.hazards.push(h);
    saveNow();
    return json(res, 200, { hazard: pubHazard(h) });
  }

  /* ---- 我的隐患列表 ---- */
  if (p === '/api/hazards' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    let list = DB.hazards.filter(h => h.userId === me.id);
    if (q) list = list.filter(h => (h.desc + h.location + h.type + h.code).toLowerCase().includes(q));
    list = list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json(res, 200, { hazards: list.map(pubHazard) });
  }

  /* ---- 案例库：已销号（闭环）/ 重大隐患 / 已确认违规的典型案例（普通用户看自己的，管理员看全部） ---- */
  if (p === '/api/cases' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const type = (url.searchParams.get('type') || '').trim();
    let list = DB.hazards.filter(h => h.status === 'done' || h.level === '重大' || (h.violation && h.violation.verdict === 'confirmed'));
    if (me.role !== 'admin') list = list.filter(h => h.userId === me.id);
    if (type && type !== 'all') list = list.filter(h => h.type === type);
    if (q) list = list.filter(h => (h.desc + h.location + h.type + (h.code || '')).toLowerCase().includes(q));
    list = list.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const typeCount = {};
    list.forEach(h => { const t = h.type || '其他'; typeCount[t] = (typeCount[t] || 0) + 1; });
    return json(res, 200, { cases: list.map(pubHazard), total: list.length, typeCount });
  }

  /* ---- 单条详情（本人 或 被共享给的人） ---- */
  const mDetail = p.match(/^\/api\/hazards\/([\w]+)$/);
  if (mDetail && method === 'GET') {
    const h = DB.hazards.find(x => x.id === mDetail[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    const shared = DB.shares.find(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    const mine = h.userId === me.id;
    if (!mine && me.role !== 'admin' && !shared) return json(res, 403, { error: '这是别人的记录' });
    if (shared && !mine) {                       // 收件人打开记录 → 记下「已查看」
      if (!shared.items) shared.items = {};
      const it = shared.items[h.id] || (shared.items[h.id] = {});
      let dirty = false;
      if (!it.viewedAt) { it.viewedAt = nowISO(); dirty = true; }
      if (!shared.readAt) { shared.readAt = it.viewedAt; dirty = true; }
      if (dirty) save();
    }
    return json(res, 200, { hazard: pubHazard(h), mine, canRectify: mine || Boolean(shared), isAdmin: me.role === 'admin' });
  }

  /* ---- 编辑隐患（本人或管理员） ---- */
  if (mDetail && method === 'PUT') {
    const h = DB.hazards.find(x => x.id === mDetail[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能编辑自己的记录' });
    const b = await readBody(req);
    const docBefore = docFieldSnap(h);
    if (typeof b.location === 'string') h.location = b.location.slice(0, 60);
    if (typeof b.desc === 'string') h.desc = b.desc.slice(0, 600);
    if (typeof b.aiHint === 'string') h.aiHint = b.aiHint.trim().slice(0, 120);
    if (typeof b.type === 'string' && b.type.trim()) h.type = b.type.slice(0, 20);
    if (LEVELS.includes(b.level)) h.level = b.level;
    if (typeof b.advice === 'string') h.advice = b.advice.slice(0, 400);
    if (typeof b.basis === 'string') h.basis = b.basis.slice(0, 200);
    if (Array.isArray(b.refIds)) h.refIds = b.refIds.filter(x => REFS.some(r => r.id === x)).slice(0, 3);
    if (typeof b.rectifyOwner === 'string') h.rectifyOwner = b.rectifyOwner.slice(0, 30);
    if (typeof b.unit === 'string') h.unit = b.unit.slice(0, 60);
    if (typeof b.inspector === 'string') h.inspector = b.inspector.slice(0, 30);
    if (b.inspection && typeof b.inspection === 'object') {
      const insp = normInspection(b.inspection);
      h.inspection = insp;
      if (insp.unit) h.unit = insp.unit;
      if (insp.place) h.location = insp.place;
      if (insp.inspectors) h.inspector = insp.inspectors;
      if (insp.industry) h.industry = insp.industry;
    }
    if (Array.isArray(b.cites)) h.cites = resolveCites(b.cites);
    if (Array.isArray(b.marks)) h.marks = normMarks(b.marks);
    if (Array.isArray(b.problems)) {
      h.problems = b.problems.map(p => ({ name: String((p && p.name) || '').trim().slice(0, 40), manual: Boolean(p && p.manual) })).filter(p => p.name).slice(0, 8);
    }
    if (typeof b.suspectVerdict === 'string' && ['confirmed', 'cleared', ''].includes(b.suspectVerdict)) {
      if (h.violation || b.suspectVerdict) h.violation = { verdict: b.suspectVerdict, note: (h.violation && h.violation.note) || '', at: nowISO() };
    }
    const docChg = docFieldChanges(docBefore, docFieldSnap(h));
    if (docChg.length) pushDocEdit(h, me, docChg);
    h.updatedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, hazard: pubHazard(h) });
  }

  /* ---- v40：现场电子签字（insp 检查人员 / site 现场负责人 / legal 单位负责人） ---- */
  const mSign = p.match(/^\/api\/hazards\/([\w]+)\/sign$/);
  if (mSign && method === 'POST') {
    const h = DB.hazards.find(x => x.id === mSign[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能给自己的记录收集签字' });
    const b = await readBody(req, 4 * 1024 * 1024);
    const role = String(b.role || '');
    if (!['insp', 'site', 'legal'].includes(role)) return json(res, 400, { error: '签字身份不正确' });
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/.exec(String(b.image || ''));
    if (!m) return json(res, 400, { error: '签名图片格式不对（需 PNG）' });
    const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    if (!buf.length || buf.length > 400 * 1024) return json(res, 400, { error: '签名图片超过 400KB，请清除后写小一点' });
    if (!(buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47)) return json(res, 400, { error: '签名图片不是有效的 PNG' });
    const dir = path.join(UPLOADS, h.userId);
    fs.mkdirSync(dir, { recursive: true });
    const file = `${h.id}_sign_${role}.png`;
    fs.writeFileSync(path.join(dir, file), buf);
    if (!h.signs || typeof h.signs !== 'object') h.signs = {};
    h.signs[role] = {
      file, at: nowISO(), by: me.nickname,
      name: String(b.name || '').trim().slice(0, 30),
      w: Math.max(0, Math.round(Number(b.w) || 0)),
      h: Math.max(0, Math.round(Number(b.h) || 0)),
      size: buf.length,
    };
    h.updatedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, signs: h.signs, hazard: pubHazard(h) });
  }

  /* ---- 五定整改通知单（本人或管理员）：定责任人 / 定整改期限 / 定整改措施 / 定整改资金 / 定应急预案 / 定验收人 ---- */
  const mOrder = p.match(/^\/api\/hazards\/([\w]+)\/order$/);
  if (mOrder && method === 'PUT') {
    const h = DB.hazards.find(x => x.id === mOrder[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能给自己的记录下整改通知单' });
    const b = await readBody(req);
    const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    const order = {
      owner: s(b.owner, 30),
      deadline: s(b.deadline, 20),
      measure: s(b.measure, 300),
      fund: s(b.fund, 40),
      emergency: s(b.emergency, 200),
      acceptor: s(b.acceptor, 30),
    };
    if (!order.owner) return json(res, 400, { error: '请填写整改责任人（定责任人）' });
    if (!order.deadline) return json(res, 400, { error: '请填写整改期限（定时间）' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(order.deadline)) return json(res, 400, { error: '整改期限格式应为 YYYY-MM-DD' });
    if (!order.measure) return json(res, 400, { error: '请填写整改措施（定措施）' });
    const prev = h.order || {};
    const docBefore = docFieldSnap(h);
    const orderNo = prev.no || nextOrderNo(h.userId);
    const nextOrder = {
      ...order,
      no: orderNo,
      issuedAt: prev.issuedAt || nowISO(),
      issuedBy: prev.issuedBy || (me.nickname || ''),
      updatedAt: nowISO(),
    };
    if (prev.service) nextOrder.service = prev.service;
    h.order = nextOrder;
    if (!h.rectifyOwner) h.rectifyOwner = order.owner;   // 台账责任人空着时顺手同步，避免两处不一致
    const docChg = docFieldChanges(docBefore, docFieldSnap(h));
    if (docChg.length) pushDocEdit(h, me, docChg);
    h.updatedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, order: h.order, hazard: pubHazard(h) });
  }
  if (mOrder && method === 'DELETE') {
    const h = DB.hazards.find(x => x.id === mOrder[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能撤销自己的整改通知单' });
    if (!h.order) return json(res, 404, { error: '这条记录还没下过整改通知单' });
    delete h.order;
    h.updatedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, hazard: pubHazard(h) });
  }

  /* ---- v43：整改通知单送达登记（已签收 / 拒签 / 留置送达，含受送达人 / 见证人 / 拒签理由或留置说明） ---- */
  const mSvc = p.match(/^\/api\/hazards\/([\w]+)\/order\/service$/);
  if (mSvc && (method === 'PUT' || method === 'DELETE')) {
    const h = DB.hazards.find(x => x.id === mSvc[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能登记自己记录的通知单送达情况' });
    if (!h.order) return json(res, 404, { error: '这条记录还没下过整改通知单' });
    const docBefore = docFieldSnap(h);
    if (method === 'DELETE') {
      if (!h.order.service) return json(res, 404, { error: '还没有送达登记' });
      delete h.order.service;
      const chg0 = docFieldChanges(docBefore, docFieldSnap(h));
      if (chg0.length) pushDocEdit(h, me, chg0);
      h.updatedAt = nowISO();
      saveNow();
      return json(res, 200, { ok: true, cleared: true, order: h.order, hazard: pubHazard(h) });
    }
    const b = await readBody(req);
    const sv = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    const state = sv(b.state, 10);
    if (!ORDER_SVC[state]) return json(res, 400, { error: '送达结果只能是 已签收 / 拒签 / 留置送达' });
    const receiver = sv(b.receiver, 30), witness = sv(b.witness, 30), note = sv(b.note, 200);
    if (state === 'signed' && !receiver) return json(res, 400, { error: '已签收需填写受送达人（签收人姓名）' });
    if (state === 'refused' && !note) return json(res, 400, { error: '拒签需填写拒签理由' });
    if (state === 'left') {
      if (!note) return json(res, 400, { error: '留置送达需填写情况说明' });
      if (!witness) return json(res, 400, { error: '留置送达需填写见证人' });
    }
    h.order.service = { state, label: ORDER_SVC[state], receiver, witness, note, at: nowISO(), by: me.nickname || '' };
    const chg = docFieldChanges(docBefore, docFieldSnap(h));
    if (chg.length) pushDocEdit(h, me, chg);
    h.updatedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true, order: h.order, hazard: pubHazard(h) });
  }

  /* ---- 生成隐患网页分享链接（不用登录，微信里点开就能看；权限：仅查看 / 可整改） ---- */
  const mLinkMake = p.match(/^\/api\/hazards\/([\w]+)\/link$/);
  if (mLinkMake && method === 'POST') {
    const h = DB.hazards.find(x => x.id === mLinkMake[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.userId !== me.id && me.role !== 'admin') return json(res, 403, { error: '只能分享自己的记录' });
    const b = await readBody(req);
    const perm = b.perm === 'rectify' ? 'rectify' : 'view';
    const id = 'ls' + rid(8);
    const days = 30;
    const expiresAt = Date.now() + days * 24 * 3600 * 1000;
    DB.linkShares.push({
      id, hazardIds: [h.id], perm, createdBy: me.id, createdByName: me.nickname,
      createdAt: nowISO(), expiresAt, views: 0, lastViewAt: null,
    });
    saveNow();
    return json(res, 200, { ok: true, id, url: '/s/' + id, perm, expiresAt: new Date(expiresAt).toISOString() });
  }

  /* ---- 再次用 AI 识别这条记录的照片（本人或收件人可用，不改动原记录） ---- */
  const mReAI = p.match(/^\/api\/hazards\/([\w]+)\/reanalyze$/);
  if (mReAI && method === 'POST') {
    const h = DB.hazards.find(x => x.id === mReAI[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    const mine = h.userId === me.id;
    const shared = DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (!mine && me.role !== 'admin' && !shared) return json(res, 403, { error: '无权查看这条记录' });
    if (!h.images || !h.images.length) return json(res, 400, { error: '这条记录没有照片' });
    if (!AI_KEY && !DS_KEY) return json(res, 400, { error: '服务器未配置识别模型' });
    const dir = path.join(UPLOADS, h.userId);
    const imgs = [];
    for (const im of h.images.slice(0, 4)) {
      const useAi = Boolean(im.aiFile);
      const f = path.join(dir, useAi ? im.aiFile : im.file);
      if (!fs.existsSync(f)) continue;
      const mime = useAi ? 'image/jpeg' : (im.mime || (im.file.endsWith('.png') ? 'image/png' : 'image/jpeg'));
      imgs.push(`data:${mime};base64,${fs.readFileSync(f).toString('base64')}`);
    }
    if (!imgs.length) return json(res, 400, { error: '照片文件丢失' });
    try {
      const hist = pickHistoryForAI(me, [h.location, h.desc, h.type].join(' '), h.id);
      const histImgs = pickHistoryImagesForAI(hist);
      const out = await analyzeWithAI(imgs, h.location || '', [], hist, histImgs);
      return json(res, 200, { ok: true, data: out });
    } catch (e) {
      return json(res, 200, { ok: false, error: e.message || 'AI 识别失败' });
    }
  }

  /* ---- 删除 ---- */
  if (mDetail && method === 'DELETE') {
    const idx = DB.hazards.findIndex(x => x.id === mDetail[1] && x.userId === me.id);
    if (idx < 0) return json(res, 404, { error: '没找到这条记录' });
    const h = DB.hazards[idx];
    const rmFiles = list => list.forEach(im => {
      [im.file, im.aiFile].filter(Boolean).forEach(name => {
        try { fs.unlinkSync(path.join(UPLOADS, me.id, name)); } catch { /* 忽略 */ }
      });
    });
    rmFiles(h.images || []);
    if (h.rectify && Array.isArray(h.rectify.photos)) rmFiles(h.rectify.photos);
    (h.audios || []).forEach(a => {
      try { fs.unlinkSync(path.join(UPLOADS, me.id, a.file)); } catch { /* 忽略 */ }
    });
    if (h.signs && typeof h.signs === 'object') Object.values(h.signs).forEach(sg => {
      if (sg && sg.file) { try { fs.unlinkSync(path.join(UPLOADS, me.id, sg.file)); } catch { /* 忽略 */ } }
    });
    DB.hazards.splice(idx, 1);
    saveNow();
    return json(res, 200, { ok: true });
  }

  /* ---- 图片（鉴权） ---- */
  const mImg = p.match(/^\/img\/([\w]+)\/(?:(r)\/)?(\d+)$/);
  if (mImg && method === 'GET') {
    const h = DB.hazards.find(x => x.id === mImg[1]);
    if (!h) return text(res, 404, '无此图');
    const ok = h.userId === me.id || me.role === 'admin' || DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (!ok) return text(res, 403, '无权查看');
    const im = mImg[2] === 'r' ? (h.rectify && h.rectify.photos ? h.rectify.photos[Number(mImg[3])] : null) : h.images[Number(mImg[3])];
    if (!im) return text(res, 404, '无此图');
    const f = path.join(UPLOADS, h.userId, im.file);
    if (!fs.existsSync(f)) return text(res, 404, '文件丢失');
    const mime = im.mime || (im.file.endsWith('.png') ? 'image/png' : im.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
    const stat = fs.statSync(f);
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': 'private, max-age=86400',
    });
    return fs.createReadStream(f).pipe(res);
  }

  /* ---- v40：电子签字图片（鉴权，与 /img/ 同权限） ---- */
  const mSignImg = p.match(/^\/sign\/([\w]+)\/(insp|site|legal)$/);
  if (mSignImg && method === 'GET') {
    const h = DB.hazards.find(x => x.id === mSignImg[1]);
    if (!h) return text(res, 404, '无此签名');
    const ok = h.userId === me.id || me.role === 'admin' || DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (!ok) return text(res, 403, '无权查看');
    const sg = h.signs && h.signs[mSignImg[2]];
    if (!sg || !sg.file) return text(res, 404, '还没有签字');
    const f = path.join(UPLOADS, h.userId, sg.file);
    if (!fs.existsSync(f)) return text(res, 404, '签名文件丢失');
    const stat = fs.statSync(f);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': stat.size,
      'Cache-Control': 'private, max-age=60',
    });
    return fs.createReadStream(f).pipe(res);
  }

  /* ---- 录音备注（鉴权） ---- */
  const mAudio = p.match(/^\/audio\/([\w]+)\/(\d+)$/);
  if (mAudio && method === 'GET') {
    const h = DB.hazards.find(x => x.id === mAudio[1]);
    if (!h) return text(res, 404, '无此音频');
    const ok = h.userId === me.id || me.role === 'admin' || DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (!ok) return text(res, 403, '无权查看');
    const a = (h.audios || [])[Number(mAudio[2])];
    if (!a) return text(res, 404, '无此音频');
    const f = path.join(UPLOADS, h.userId, a.file);
    if (!fs.existsSync(f)) return text(res, 404, '文件丢失');
    const stat = fs.statSync(f);
    res.writeHead(200, {
      'Content-Type': a.mime || 'audio/webm',
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=86400',
    });
    return fs.createReadStream(f).pipe(res);
  }

  /* ---- 导出 xlsx / csv ---- */
  if (p === '/api/export.xlsx' && method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    const scopeAll = me.role === 'admin' && url.searchParams.get('scope') === 'all';
    let list = scopeAll ? DB.hazards.slice() : DB.hazards.filter(h => h.userId === me.id);
    if (ids.length) list = list.filter(h => ids.includes(h.id));
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!list.length) return text(res, 400, '没有可导出的记录');
    const ownerNames = {};
    DB.users.forEach(u => { ownerNames[u.id] = u.nickname; });
    const buf = buildXlsx(ledgerRows(list, ownerNames), LEDGER_WIDTHS);
    const fn = encodeURIComponent(`隐患台账_${me.nickname}_${bjYmd()}.xlsx`);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="ledger.xlsx"; filename*=UTF-8''${fn}`,
      'Content-Length': buf.length,
    });
    return res.end(buf);
  }

  if (p === '/api/export.csv' && method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
    let list = DB.hazards.filter(h => h.userId === me.id);
    if (ids.length) list = list.filter(h => ids.includes(h.id));
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (!list.length) return text(res, 400, '没有可导出的记录');
    const csv = csvOf(ledgerRows(list, { [me.id]: me.nickname }));
    const fn = encodeURIComponent(`隐患台账_${me.nickname}_${bjYmd()}.csv`);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="ledger.csv"; filename*=UTF-8''${fn}`,
      'Content-Length': Buffer.byteLength(csv),
    });
    return res.end(csv);
  }

  /* ---- 生成 7 天有效的 Excel 分享链接 ---- */
  if (p === '/api/export/share' && method === 'POST') {
    const b = await readBody(req);
    const ids = Array.isArray(b.ids) ? b.ids.filter(Boolean) : [];
    let list = DB.hazards.filter(h => h.userId === me.id);
    if (ids.length) list = list.filter(h => ids.includes(h.id));
    if (!list.length) return json(res, 400, { error: '没有可分享的记录' });
    const id = 'es' + rid(10);
    const expiresAt = Date.now() + 7 * 24 * 3600 * 1000;
    DB.exportShares.push({ id, userId: me.id, hazardIds: list.map(h => h.id), createdAt: nowISO(), expiresAt });
    saveNow();
    return json(res, 200, { ok: true, url: '/api/export-share/' + id, expiresAt: new Date(expiresAt).toISOString() });
  }

  /* ---- 站内发送 ---- */
  if (p === '/api/share' && method === 'POST') {
    const b = await readBody(req);
    const to = DB.users.find(u => u.id === b.toUserId);
    if (!to) return json(res, 400, { error: '收件人不存在' });
    if (to.id === me.id) return json(res, 400, { error: '不能发给自己' });
    if (to.disabled) return json(res, 400, { error: '对方账户已经停用' });
    if (!areColleagues(me.id, to.id)) {
      return json(res, 403, { error: '只能发送给已经互相添加的同事。请先到「我的 → 添加同事」里互相添加。' });
    }
    const ids = (b.hazardIds || []).filter(id => DB.hazards.some(h => h.id === id && h.userId === me.id));
    if (!ids.length) return json(res, 400, { error: '没有可发送的记录' });
    const shareId = 's' + rid(6);
    const list = DB.hazards.filter(h => ids.includes(h.id)).sort((a, b2) => a.createdAt.localeCompare(b2.createdAt));
    const buf = buildXlsx(ledgerRows(list, { [me.id]: me.nickname }), LEDGER_WIDTHS);
    fs.writeFileSync(path.join(SHARES, shareId + '.xlsx'), buf);
    const share = {
      id: shareId, fromUserId: me.id, fromName: me.nickname,
      toUserId: to.id, toName: to.nickname,
      hazardIds: ids, count: ids.length,
      note: String(b.note || '').slice(0, 200),
      file: shareId + '.xlsx',
      createdAt: nowISO(), readAt: null, items: {},
    };
    DB.shares.push(share);
    saveNow();
    return json(res, 200, { share });
  }

  /* ---- 收件箱 ---- */
  if (p === '/api/inbox' && method === 'GET') {
    const list = DB.shares.filter(s => s.toUserId === me.id && !s.deletedByRecipient)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return json(res, 200, {
      shares: list.map(s => ({
        ...s,
        hazards: s.hazardIds.map(id => {
          const h = DB.hazards.find(x => x.id === id);
          return h ? {
            id: h.id, code: h.code, createdAt: h.createdAt, location: h.location,
            desc: h.desc, type: h.type, level: h.level, advice: h.advice, status: h.status,
            images: h.images.map((im, i) => ({ idx: i })),
          } : null;
        }).filter(Boolean),
      })),
    });
  }

  /* ---- 删除收到的分享（仅收件人可删，软删除，不影响发送方「我发出的」） ---- */
  const mInboxDel = p.match(/^\/api\/inbox\/([\w]+)$/);
  if (mInboxDel && method === 'DELETE') {
    const s = DB.shares.find(x => x.id === mInboxDel[1] && x.toUserId === me.id);
    if (!s || s.deletedByRecipient) return json(res, 404, { error: '没找到这条收到的记录' });
    s.deletedByRecipient = true;
    s.deletedAt = nowISO();
    saveNow();
    return json(res, 200, { ok: true });
  }

  /* ---- 下载共享包 ---- */
  const mDl = p.match(/^\/api\/share\/([\w]+)\/download$/);
  if (mDl && method === 'GET') {
    const s = DB.shares.find(x => x.id === mDl[1]);
    if (!s) return text(res, 404, '不存在');
    if (s.toUserId === me.id && s.deletedByRecipient) return text(res, 410, '这条分享已删除');
    if (s.toUserId !== me.id && s.fromUserId !== me.id) return text(res, 403, '无权下载');
    const f = path.join(SHARES, s.file);
    if (!fs.existsSync(f)) return text(res, 404, '文件丢失');
    const buf = fs.readFileSync(f);
    const fn = encodeURIComponent(`隐患上报表_${s.fromName}_${s.createdAt.slice(0, 10)}.xlsx`);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="hazard.xlsx"; filename*=UTF-8''${fn}`,
      'Content-Length': buf.length,
    });
    return res.end(buf);
  }

  /* ---- 标为已读 ---- */
  const mRead = p.match(/^\/api\/share\/([\w]+)\/read$/);
  if (mRead && method === 'POST') {
    const s = DB.shares.find(x => x.id === mRead[1] && x.toUserId === me.id);
    if (!s || s.deletedByRecipient) return json(res, 404, { error: '不存在' });
    s.readAt = s.readAt || nowISO();
    if (!s.items) s.items = {};
    for (const hid of s.hazardIds) {
      const it = s.items[hid] || (s.items[hid] = {});
      if (!it.viewedAt) it.viewedAt = s.readAt;
    }
    saveNow();
    return json(res, 200, { ok: true });
  }

  /* ---- 上传整改（整改完成→AI 复核→待管理员审核 / 还需几天→整改中） ---- */
  const mRect = p.match(/^\/api\/hazards\/([\w]+)\/rectify$/);
  if (mRect && method === 'POST') {
    const b = await readBody(req, 150 * 1024 * 1024);
    const h = DB.hazards.find(x => x.id === mRect[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    const shared = DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (h.userId !== me.id && !shared && me.role !== 'admin') return json(res, 403, { error: '只能整改自己的或发给你的记录' });
    const out = await applyRectify(h, me, b);
    if (out.error) return json(res, out.code || 400, { error: out.error });
    return json(res, 200, { ok: true, rectify: out.rectify, hazard: pubHazard(h) });
  }

  /* ---- 管理员人工审核整改：批准销号 / 退回整改 ---- */
  const mReview = p.match(/^\/api\/hazards\/([\w]+)\/review$/);
  if (mReview && method === 'POST') {
    if (me.role !== 'admin') return json(res, 403, { error: '只有管理员能审核整改' });
    const b = await readBody(req);
    const h = DB.hazards.find(x => x.id === mReview[1]);
    if (!h) return json(res, 404, { error: '记录不存在' });
    if (h.status !== 'reviewing') return json(res, 409, { error: '这条记录现在不是「待审核」状态' });
    if (!h.rectify || h.rectify.mode === 'progress') return json(res, 409, { error: '这条记录还没有提交整改完成' });
    const approve = Boolean(b.approve);
    const comment = String(b.comment || '').slice(0, 200);
    if (!approve && !comment) return json(res, 400, { error: '退回整改请写一句审核意见，方便整改人知道怎么改' });
    h.rectify.adminReview = { status: approve ? 'approved' : 'rejected', byId: me.id, byName: me.nickname, at: nowISO(), comment };
    h.rectify.manual = approve;
    if (approve) {
      h.status = 'done'; h.doneAt = nowISO(); h.doneBy = me.nickname;
      DB.shares.forEach(s => {
        if (s.hazardIds.includes(h.id) && s.items && s.items[h.id]) s.items[h.id].rectifiedAt = h.doneAt;
      });
    } else {
      h.status = 'open'; h.doneAt = null;
    }
    saveNow();
    return json(res, 200, { ok: true, hazard: pubHazard(h) });
  }

  /* ---- 标记整改 / 改回待整改（本人或收件人；人工确认） ---- */
  const mDone = p.match(/^\/api\/hazards\/([\w]+)\/status$/);
  if (mDone && method === 'POST') {
    const b = await readBody(req);
    const h = DB.hazards.find(x => x.id === mDone[1]);
    if (!h) return json(res, 404, { error: '没找到' });
    const shared = DB.shares.some(s => s.toUserId === me.id && !s.deletedByRecipient && s.hazardIds.includes(h.id));
    if (h.userId !== me.id && !shared) return json(res, 403, { error: '无权修改这条记录' });
    const done = b.status === 'done';
    h.status = done ? 'done' : 'open';
    if (done) {
      h.doneAt = nowISO();
      h.doneBy = me.nickname;
      if (h.rectify && b.manual) h.rectify.manual = true;
      DB.shares.forEach(s => {
        if (s.toUserId === me.id && s.hazardIds.includes(h.id)) {
          if (!s.items) s.items = {};
          const it = s.items[h.id] || (s.items[h.id] = {});
          if (!it.viewedAt) it.viewedAt = nowISO();
          it.rectifiedAt = nowISO();
          if (!s.readAt) s.readAt = nowISO();
        }
      });
    } else {
      h.doneAt = null;
      if (h.rectify) { h.rectify.adminReview = null; h.rectify.manual = false; }
      DB.shares.forEach(s => {
        if (s.toUserId === me.id && s.hazardIds.includes(h.id) && s.items && s.items[h.id]) s.items[h.id].rectifiedAt = null;
      });
    }
    saveNow();
    return json(res, 200, { ok: true, hazard: pubHazard(h) });
  }

  /* ---- 我发出的记录（带查看 / 整改状态） ---- */
  if (p === '/api/sent' && method === 'GET') {
    const list = DB.shares.filter(s => s.fromUserId === me.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(s => {
        const items = s.hazardIds.map(id => {
          const h = DB.hazards.find(x => x.id === id);
          if (!h) return null;
          const it = (s.items || {})[id] || {};
          const done = h.status === 'done';
          const reviewing = h.status === 'reviewing';
          const viewed = Boolean(it.viewedAt || s.readAt);
          return {
            id: h.id, code: h.code, location: h.location, desc: h.desc, type: h.type, level: h.level,
            status: done ? 'rectified' : reviewing ? 'reviewing' : (viewed ? 'viewed' : 'unviewed'),
            viewedAt: it.viewedAt || (viewed ? s.readAt : null),
            rectifiedAt: done ? (it.rectifiedAt || h.doneAt || null) : null,
            hasRectify: Boolean(h.rectify),
          };
        }).filter(Boolean);
        return {
          id: s.id, toName: s.toName, toUserId: s.toUserId, createdAt: s.createdAt,
          readAt: s.readAt || null, note: s.note || '', count: s.count,
          items,
          summary: {
            total: items.length,
            unviewed: items.filter(x => x.status === 'unviewed').length,
            viewed: items.filter(x => x.status === 'viewed').length,
            reviewing: items.filter(x => x.status === 'reviewing').length,
            rectified: items.filter(x => x.status === 'rectified').length,
          },
        };
      });
    return json(res, 200, { sent: list });
  }

  /* ---- 退出 ---- */
  if (p === '/api/logout' && method === 'POST') {
    const h = req.headers['authorization'] || '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : (url.searchParams.get('t') || '');
    if (token) delete DB.sessions[token];
    saveNow();
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: '接口不存在' });
}

/* ---------------- 启动 ---------------- */
// 正式版不预置演示账号；只在没有管理员时创建创始管理员账户
(function ensureAdmin() {
  if (DB.users.some(u => u.role === 'admin')) return;
  const nickname = process.env.ADMIN_NICK || '创始人';
  const password = process.env.ADMIN_PASS || 'anxun2026';
  let u = DB.users.find(x => x.nickname === nickname);
  if (u) {
    u.role = 'admin'; u.disabled = false; u.salt = rid(8); u.passHash = hashPass(password, u.salt);
    if (!u.publicId) u.publicId = genPublicId();
  } else {
    const salt = rid(8);
    u = { id: uid(), publicId: genPublicId(), nickname, role: 'admin', salt, passHash: hashPass(password, salt), createdAt: nowISO(), disabled: false };
    DB.users.push(u);
  }
  saveNow();
  console.log('已创建创始管理员账户：' + nickname);
})();
const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: e.message || '服务出错' });
    else res.end();
  });
});
server.keepAliveTimeout = 65000;   // 默认 5s 偏短，浏览器/代理复用空闲连接时容易 ERR_CONNECTION_RESET
server.headersTimeout = 66000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`安巡智检 多账户版 已启动： http://127.0.0.1:${PORT}`);
  console.log(`AI Key：${AI_KEY ? '已配置（' + AI_VISION + '）' : '未配置，可手动填写隐患内容'}`);
});