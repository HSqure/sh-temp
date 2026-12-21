# SH.TEMP — 上海气温行情终端

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

把真实机场气温观测当作金融行情，基于 TradingView Lightweight Charts™ 5.0.9 展示。

## Ubuntu 快速启动

```bash
sudo apt update
sudo apt install -y python3 tzdata ca-certificates unzip
unzip sh-temp-ubuntu.zip
cd sh-temp
./run.sh
```

浏览器访问 [127.0.0.1:8765](http://127.0.0.1:8765)。Ubuntu ZIP 随附图表库和虹桥站实测快照，解压后可离线启动。刷新观测需要连接 IEM。建议 Ubuntu 22.04/24.04 或更新，Python 3.9+。端口仅绑定本机。

从 Git 源码启动时，请另行安装 `nodejs npm`。缺少图表库时，`run.sh` 会用锁文件安装依赖。缺少行情快照时，它会下载数据并聚合。

```bash
# 更新数据至当前时间（2026 年内），保留历史完整年度缓存
./run.sh --year 2026
# 强制重新下载
./run.sh --year 2026 --refresh
# 固定样本截止时间（北京时间，结束时间不包含）
./run.sh --year 2026 --end 2026-12-01
# 默认从 2014 年下载，若只需短区间可指定目标年前的年数
./run.sh --year 2026 --warmup-years 5
# 下载与运行分开
python3 fetch.py --year 2026
./run.sh
# 检查算法
python3 -m unittest discover -s tests -v
node --check public/app.js
```

## 数据来源与备用方式

默认数据源：Iowa Environmental Mesonet (IEM)，中国机场站 ZSSS（上海虹桥）。使用 METAR（Meteorological Aerodrome Report，航空例行天气报告）routine 与 special 报告类型 3、4，返回华氏温度并转换为摄氏度。站点档案只代表虹桥附近实测条件，不等同于上海全市面平均气温。接口无需密钥，受服务端限流、档案完整度和网络连接影响。每次请求按自然年分段，带超时、重试及缓存。当前年度每次更新重新拉取；过去年度复用对应时间区间的缓存。下载失败不会覆盖已生成的 market.json。

- 站点元数据：https://mesonet.agron.iastate.edu/sites/site.php?network=CN__ASOS&station=ZSSS
- 下载页面：https://mesonet.agron.iastate.edu/request/download.phtml?network=CN__ASOS
- API 文档：https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?help=

如果自动下载受阻，可以通过上述网页下载 ZSSS、Temperature、UTC 时区、routine + special 的 CSV，再运行：

```bash
./run.sh --year 2026 --csv /path/to/observations.csv --csv-timezone UTC
```

默认支持 `station,valid,tmpf`（华氏）和 `time,temperature`（摄氏）等字段。导入文件建议包含 2014 年以来的观测。无时区的时间戳使用 `--csv-timezone` 解释；带时区的时间戳按其自身偏移转换。导入文件应仅包含同一站点、同一来源数据。也可以导入小时再分析数据，但单点每小时只会生成十字星，不能据此推测小时内最高最低温。不要混用站点实测与模型估算。

如需手动请求（示例为北京时间 2026 年 1 月）：

```bash
curl -fL --retry 3 --max-time 120 -o january.csv \
'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=ZSSS&data=tmpf&sts=2025-12-31T16%3A00%3A00Z&ets=2026-01-31T16%3A00%3A00Z&tz=UTC&format=onlycomma&report_type=3%2C4'
```

## 行情计算约定

- 支持 1H、2H、4H、D、W、M、Y 七个周期，全部直接从同一原始观测聚合为 OHLC。开盘为第一笔观测，收盘为最后一笔，最高最低为观测极值。按北京时间周一开周、月初开月、1 月 1 日开年。跨年周按周一起点显示。
- 数据稀疏时影线只能代表已观测到的极值，真实连续气温可能超过该区间。只有一个样本的周期 OHLC 相等（十字星）。完全缺测周期显示空白，不向前填充或插值；小时覆盖率为有至少一次观测的小时数 / 周期总小时数。
- MA5/10/20/60 是对应周期的收温简单移动平均；布林带为 N 个收温的均值 ± k 倍总体标准差，默认 N=20，k=2，计算前不对收温作显示精度截断。遇完全缺测的周期，滚动指标重置；部分缺测但有观测的周期仍参与计算，覆盖率可在悬停时查看。最后未完结周期也会实时参与指标计算。
- 默认历史从 2014 年开始。切换到年线会打开全部历史，其他周期可通过“全部历史”查看。历史收温用于预热指标，年线指标需要各自对应的连续年数。已有旧快照时，运行 `python3 fetch.py --year 2026` 可补齐历史和年线。
- “视口最高 / 最低”统计当前可见 K 线的最高温和最低温，随缩放、拖拽和周期切换更新。
- 最新值是最后一条实际观测。请求时间范围截断的周期标为未覆盖完整。已结束的周期仍可能存在缺测，小时覆盖率会单独显示。图表按北京时间显示，原始 JSON 使用 Unix UTC 秒。
- 红涨绿跌。鼠标滚轮缩放、拖拽平移，十字光标可读取行情。手机支持触控。可切换周期和历史范围、开关均线和布林带，并导出图表 PNG 与当前加载周期的 CSV。
- 配色提供自动、白天、黑夜三种选项。自动配色按设备本地时间切换，06:00 起为白天，18:00 起为黑夜。手动选项保存在当前浏览器，切换配色会保留图表视野。

## 文件结构

```text
fetch.py              下载、解析、聚合、生成数据
run.sh                一键启动
package.json          图表库依赖与本地复制脚本
package-lock.json     图表库及传递依赖锁文件
public/index.html     行情终端
public/style.css      响应式布局与主题
public/app.js         图表与技术指标
public/data/          生成 market.json
public/vendor/        ZIP 中随附图表库和许可证，源码启动时由 npm 生成
cache/                原始档案与清洗后的 observations.csv
tests/test_fetch.py   聚合、时区和缺测单元测试
REPORT.md             2026 年截至 11 月 30 日的实测行情复盘
```

## 验证与许可证

本项目的原创代码和文档采用 [MITNC-1.0（MIT + NO CLAUDE）](LICENSE)。第三方图表库和气象数据沿用各自的使用条款。

项目以 Python 单元测试和 JavaScript、Bash 语法检查验证。ZIP 交付使用 IEM 实测数据，观察截止到北京时间 2026-11-30 22:00。图表库由 TradingView 提供，采用 Apache-2.0 许可。页面保留 TradingView 链接和图表署名，ZIP 随附 LICENSE 和 NOTICE。
