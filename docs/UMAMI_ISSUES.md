# Umami 待解决问题记录

> 用途：记录自建 Umami 两个图表问题的现象、已做检查与后续排查方向，避免上下文丢失。
> 站点：`https://snowy.xz.cn`（2026-12-18 起，原 `http://124.223.166.233`）
> 统计后台：`https://snowy.xz.cn/stats`
> 记录日期：2026-11-16（最后更新 2026-12-23）
> 状态：图表时区问题**已结案**（2026-12-10）；扫描器记录按第七、八节持续处置

---

## 一、现象

### 问题 1：Websites 页面柱状图时间偏移

- 本地 10:00 左右的访问，在图表上显示在凌晨 `00:00am` 附近。
- 后台 `Settings` 中已选择正确时区，服务器系统时区也是 `Asia/Shanghai`。
- 数据本身能正常统计（Overview 有 Visitors / Views）。
- **2026-12-10 结论**：确实存在 8 小时偏移。Umami 写入 UTC 时刻字面量，而数据库会话时区为 `Asia/Shanghai`，被当成本地时间解析，存储整体早 8 小时。修复方式：`ALTER DATABASE umami SET timezone TO 'UTC'` 并重启 umami。2026-12-08 的「口径正常」结论作废。

### 问题 2：Realtime 页面柱状图空白

- Realtime 页面在 30 分钟内有多条访问记录，但图表没有任何柱子。
- 同期请求日志显示接口正常返回：

  ```text
  GET /stats/api/realtime/320a53f1-31c8-426b-9c13-d0d2b5ec9a17 HTTP/1.1  200  374
  ```

- 同一时间 `POST /stats/api/send` 返回 200，说明打点与入库正常。

---

## 二、当前环境

| 项 | 值 |
| --- | --- |
| 站点 | `http://124.223.166.233`（Nginx :80，root `/var/www/blog_firefly/dist`） |
| Umami | 源码部署，`/opt/umami`，Next.js 16.4.2，`output: standalone` |
| 进程 | systemd `umami.service`，`ExecStart=/usr/bin/node /opt/umami/.next/standalone/server.js` |
| 监听 | `127.0.0.1:3001`（未暴露公网） |
| 数据库 | 本机 PostgreSQL，库 `umami` |
| 反代 | `location /stats` → `http://127.0.0.1:3001` |
| 前端配置 | `src/config/analyticsConfig.ts`，`scriptUrl=http://124.223.166.233/stats/script.js` |
| Website ID | `320a53f1-31c8-426b-9c13-d0d2b5ec9a17` |

`/etc/umami.env`（已脱敏）：

```ini
BASE_PATH=/stats
DATABASE_TYPE=postgresql
DATABASE_URL=postgresql://umami:<密码>@localhost:5432/umami
APP_SECRET=<32字节随机串>
PORT=3001
HOSTNAME=127.0.0.1
NODE_ENV=production
HOME=/home/ubuntu
TZ=Asia/Shanghai
```

Nginx 当前关键配置：

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

location /stats {
    proxy_pass http://127.0.0.1:3001;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
}
```

---

## 三、已完成并确认正常

### 部署与链路

- [x] PostgreSQL 安装、`umami` 库与用户创建、密码已修正并可连接
- [x] `pnpm build` 成功，`.next/BUILD_ID` 存在
- [x] `BASE_PATH` 已编译进产物：`routes-manifest.json` 的 `basePath` 为 `/stats`
- [x] 启动方式已从 `pnpm start`（`next start`）改为 standalone server，日志不再出现
      `"next start" does not work with "output: standalone"` 警告
- [x] `curl -I http://127.0.0.1:3001/stats` 返回 `200`
- [x] `ss -lntp` 显示监听 `127.0.0.1:3001`
- [x] 常驻内存约 145 MB，systemd 状态 `active (running)`
- [x] Nginx `location /stats` 生效，`http://124.223.166.233/stats` 可打开，可登录，可改密码
- [x] Nginx 已加 `proxy_buffering off` / `proxy_read_timeout 3600s` / Upgrade map

### 数据采集

- [x] 站点首页与文章页已注入统计脚本，`data-website-id` 正确
- [x] `POST /stats/api/send` 返回 200，访问有入库
- [x] Overview 能看到 Visitors / Views / Pages 数据
- [x] `GET /stats/api/realtime/<websiteId>` 返回 200（响应约 374 字节）

### 时区

- [x] 服务器系统时区为 `Asia/Shanghai`（`timedatectl status` 已确认）
- [x] `/etc/umami.env` 中存在 `TZ=Asia/Shanghai`，改后已 `systemctl restart umami`
- [x] Umami 后台 Settings 已选择正确时区
- [x] 浏览器强制刷新后两个问题依旧

### 构建期历史问题（已绕过）

- [x] `scripts/build-geo.js` 在打印 `Saved geo database` 后挂住，已通过临时替换为空脚本完成构建，构建后已还原
- [x] `geo/GeoLite2-City.mmdb`（48 MB）存在

---

## 四、尚未验证的怀疑点

按优先级排列，逐条执行并把结果补到本文档。

### 1. 数据库里的时间到底存成什么

```bash
psql "postgresql://umami:<密码>@localhost:5432/umami" -c "show timezone;"
psql "postgresql://umami:<密码>@localhost:5432/umami" -c "
  select created_at,
         created_at at time zone 'Asia/Shanghai' as local_time,
         url_path
  from website_event
  order by created_at desc
  limit 10;"
```

- `local_time` 与实际访问时间一致 → 存储正确，问题在 UI 层。
- 差 8 小时（通常是早 8 小时）→ 写入端提交的是 UTC 时刻，而数据库会话时区是东八区，PG 按本地时间解析。修复：

  ```bash
  sudo -u postgres psql -d umami -c "ALTER DATABASE umami SET timezone TO 'UTC';"
  sudo systemctl restart umami
  ```

  `TZ` 环境变量只影响 Node 进程，与写库时区无关，不要去改它。

### 2. 是否是「站点级时区」而非「用户偏好」

Umami 可能同时存在用户偏好时区与站点时区：

- 检查 `/stats/websites/320a53f1-31c8-426b-9c13-d0d2b5ec9a17/settings` 是否有 Timezone 字段；
- 只有站点级时区才会影响该站点所有报表的展示与分桶。

### 3. Realtime 接口返回的 374 字节内容是什么

需要带登录态抓取，或直接从前端 DevTools 复制响应：

1. 打开 Realtime 页面；
2. DevTools → Network → 过滤 `realtime`；
3. 查看 `GET /stats/api/realtime/<websiteId>` 的 Response。

判断：

- 返回空数组 `[]` 或 `{"data":[]}` → 服务端认为窗口内无数据，重点查时间窗口计算；
- 返回有数据但页面空白 → 前端渲染问题（chunk、图表库、缓存）。

### 4. 前端静态资源与缓存

```bash
# Nginx 里是否有前端资源 404
sudo grep -E ' /stats/_next/.* (404|500) ' /var/log/nginx/access.log | tail -20

# standalone 静态资源是否存在
cd /opt/umami
ls .next/standalone/.next/static | head
ls .next/standalone/public | head

# 取一个真实 chunk 验证可访问
curl -sL http://127.0.0.1:3001/stats | grep -o '/stats/_next/static/[^"]*\.js' | head -3
```

浏览器侧还要排除：

- 强制刷新无效时，试无痕窗口；
- 排除广告拦截 / 隐私类扩展（可能拦截 `/stats/api/realtime` 长连接）；
- 排除 Service Worker 缓存（DevTools → Application → Service Workers → Unregister）。

### 5. Umami 版本已知问题

- 当前为 Next.js 16.4.2，属较新版本，建议记录具体 Umami tag：

  ```bash
  git -C /opt/umami describe --tags
  git -C /opt/umami log -1 --format='%H %ci'
  ```

- 到 Umami GitHub Issues 搜索关键词：`realtime chart empty`、`timezone offset chart`、`hours offset UTC`，确认是否已知缺陷。

### 6. 图表时间轴的真实口径

需要确认 Websites 页柱状图是：

- 按小时分桶（0–23）还是按日期分桶；
- 分桶依据是浏览器本地时区、用户设置时区，还是服务端 `TZ`。

确认方法：同一天内制造 3 次访问（如 10:00、14:00、20:00），看各柱子落在哪些刻度，即可反推口径。

---

## 五、临时替代方案（不影响继续用）

- 统计本身可用：Overview、Pages、Sessions 数据准确，只是图表轴与实时视图异常。
- 需要精确时间明细时，直接查库：

  ```bash
  psql "postgresql://umami:<密码>@localhost:5432/umami" -c "
    select created_at at time zone 'Asia/Shanghai' as local_time,
           url_path, referrer_path
    from website_event
    order by created_at desc
    limit 50;"
  ```

- 需要「近 30 分钟访问」时，同样用上面的 SQL 过滤 `created_at` 即可替代 Realtime。

---

## 六、相关文件

| 位置 | 说明 |
| --- | --- |
| `/opt/umami` | Umami 源码与构建产物 |
| `/etc/umami.env` | 运行环境变量（含 TZ、HOSTNAME、数据库连接） |
| `/etc/systemd/system/umami.service` | 启动命令（standalone server） |
| `/etc/nginx/conf.d/blog_firefly.conf` | `/stats` 反代与实时长连接配置 |
| `src/config/analyticsConfig.ts` | 前端脚本地址与 Website ID |
| `docs/UMAMI_PLAN.md` | 部署与接入文档 |
| `docs/tmp.txt` | 排查过程中的原始终端输出（可随时删除） |

---

## 七、结论与处置（2026-12-08）

### 7.1 垃圾访问的来源

扫描器请求不存在的路径（`/.env`、`/wp-json?x=1`、`/xxx.php`），Nginx 按 `error_page 404 /404.html` 返回自定义 404 页；该页当时注入了 Umami 脚本，执行后即产生一条假访问。

```
扫描 → 404 → 404 页执行统计脚本 → POST /stats/api/send → 入库
```

典型特征：路径为攻击探测路径、UA 是十年前的假 UA（如 `Android 6.0 / Chrome 99 / MicroMessenger 7.0.1`）、来源是国内云主机、时间集中在凌晨 2–5 点。

### 7.2 处置

**（1）404 页不再注入统计脚本**

`Layout.astro` 与 `MainGridLayout.astro` 新增 `enableAnalytics` 开关（默认 `true`），`404.astro` 传 `false`，一并覆盖 Umami / GA / Clarity / 51la。已验证 `dist/404.html` 不含 `script.js`，其余页面不受影响。

**（2）排除自己的访问（两层）**

| 层 | 做法 | 说明 |
| --- | --- | --- |
| 浏览器 | 控制台执行 `localStorage.setItem('umami.disabled', 1)` | Umami 官方支持，按站点生效；清除站点数据后失效 |
| 服务端 | `/etc/umami.env` 加 `IGNORE_IP=1.2.3.4/32,5.6.7.8/32` 后重启 `umami` | 对扫描器无效（它们会换 IP），只用于排除自己 |

### 7.3 清理历史垃圾数据

执行前先备份：`sudo -u postgres pg_dump -d umami | gzip > ~/umami-$(date +%F).sql.gz`。

```sql
delete from website_event
where website_id = '320a53f1-31c8-426b-9c13-d0d2b5ec9a17'
  and (
       url_path ilike '%.php%'     or url_path ilike '/.env%'
    or url_path ilike '/wp-%'      or url_path ilike '/api/%'
    or url_path ilike '/admin/%'   or url_path ilike '/config/%'
    or url_path ilike '/fog/%'     or url_path ilike '%phpinfo%'
    or url_path ilike '/assets/%'  or url_path ilike '/_astro/%'
    or url_path ilike '/v1/%'      or url_path ilike '/latest/%'
  );

-- 再清理因此变空的会话（有真实访问的会话会保留）
delete from session_data   d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from session_link   d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from session_replay d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from heatmap_event  d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from error_event    d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from revenue        d where not exists (select 1 from website_event e where e.session_id = d.session_id);
delete from session        s where not exists (select 1 from website_event e where e.session_id = s.session_id);
```

实测（2026-12-08）：删除事件 53 条、空会话 35 个。清理后需 `sudo systemctl restart umami`，侧边栏数字要重新 `pnpm build` 才更新快照。

### 7.4 换域名时注意

- `src/config/analyticsConfig.ts` 的 `scriptUrl` / `replaysScriptUrl` 必须同步改为 HTTPS 域名，否则混合内容拦截会让统计归零；
- Umami 后台站点 Domain 更新为新域名，并考虑给脚本加 `data-domains` 限定来源；
- `localStorage` 标记按域名生效，新域名需重设一次；`IGNORE_IP` 不受影响。

---

## 八、2026-12-23：第三轮扫描器处置

### 8.1 现象与证据

近 10 条「国内凌晨、仅访问 `/`」记录。把 Nginx 日志按时间与 UA 对齐后，全部落在云主机代理池上：

| 时间（12-23） | 出口 IP | UA | 判定 |
| --- | --- | --- | --- |
| 03:25 / 03:47 / 04:36 | `220.196.160.144` / `129.211.167.200` / `43.144.106.92` | Mac OS X 10_15_7 / Chrome 131 | 同一 UA 换三个 IP 的代理池 |
| 06:40 / 06:51 / 07:00 | `180.101.244.14` / `220.196.160.73` / `180.101.245.251` | `iPhone OS 13_2_3`（2019 年 UA） | 假 iPhone；`.14` 同 IP 先发过 `zgrab/0.x` |
| 13:27 / 13:39 / 13:51 | `98.81.224.44` / `3.81.54.161` / `54.209.177.95` | `iPhone OS 18_7_8` / Version 26.0 | AWS EC2，伪造 iOS，屏幕报 `1920x1080` |
| 10:02 | `171.13.14.75` 及同段 4 个 IP | Chrome/151 | 并行整站采集器 |

近七天 69 个会话中约 36 个可确认为机器人，真实访客约 3–5 人/天。

### 8.2 处置

**（1）前端补 iOS 一致性校验**（`src/components/analytics/UmamiAnalytics.astro`）

在 `__umamiBeforeSend` 中新增两条，命中即丢弃：

- `/iPhone|iPad|iPod/` 且 `navigator.maxTouchPoints === 0`（桌面伪造 iOS UA）；
- `/iPhone|iPad|iPod/` 且 `screen.width > 1400`（iPhone 不可能这么宽）。

**（2）Nginx 从「双空拦截」升级为「来源必须本站」**

```nginx
map $http_origin $umami_origin_ok      { default 0; "~*^https://snowy\.xz\.cn$" 1; }
map $http_referer $umami_referer_ok    { default 0; "~*^https?://snowy\.xz\.cn(/|$)" 1; }
map "$umami_origin_ok$umami_referer_ok" $umami_bad_sender { default 0; "00" 1; }
map $http_accept_language $umami_no_lang { default 0; "" 1; }
```

`location = /stats/api/send` 依次判断 `$umami_block_ua`、`$umami_bad_sender`、`$umami_no_lang`，再进 `limit_req`；原 `$umami_reject_no_origin` 可保留也可删除。

**（3）清理历史数据**

按六类删除事件后清空会话：iOS UA + 桌面分辨率、`800x600`、`1080x1920`、单会话 ≥20 页、海外机房城市（Ashburn / Reston / Boardman / Paris / Haarlem / Groningen / Helsinki / Falkenstein 等）、已证实时段（03:00–05:00、06:30–07:10、10:00–10:05）。删除后重启 `umami`，侧边栏数字需重新 `pnpm build`。

### 8.3 验证

- 19:48 真实访客（西安、Android 17、`367x814`、Quark）正常入库，未被误伤；
- 伪造请求返回 403、假站点 ID 返回 400，规则链路正常；
- 当前 403 全部来自自测 `curl`，尚无真实机器人被拦的样本。

### 8.4 遗留

- ~~8 条 `430x932` 的凌晨记录~~ 已并入 8.5 全量审核并删除；
- `zgrab`、`masscan` 等扫描器 UA 尚未加入黑名单；
- 需观察 1–2 天，确认 `night_0_6` 回落、403 开始出现真实拦截。

### 8.5 全量 iOS 审核（同日）

对全部 17 条 iOS 会话复核，判掉 16 条，仅保留 1 条：

| 指纹 | 数量 | 判定依据 |
| --- | --- | --- |
| `430x932 / zh-CN` | 14 | 12-04 03:35:57–03:36:24 出现 6 个不同 `session_id`（Umami 的 id 由 websiteId + UA + IP 派生，等价于 6 个出口 IP）；同一 id 跨天回访且只打 `/` |
| `390x664` | 1 | 4 秒内对 `/archive/` 重复 4 次，间隔 0.27–1.3s |
| `430x739` | 1 | iOS 无此分辨率 |
| `390x844 / zh-HK / 广州 / ios-webview` | 1 | 真人（微信内置浏览器，有城市，浏览行为正常） |

处理：删除 16 条会话及事件后重启 `umami`，此后 iOS 基线为 1 条。

### 8.6 后续策略

**（1）前端追加两条环境指纹**（`UmamiAnalytics.astro`，仅对移动 UA 生效）

- WebGL 渲染器命中 `SwiftShader|llvmpipe|Software Rasterizer|Basic Render Driver` → 丢弃；取不到渲染器时不拦，避免误伤 iOS Safari；
- `matchMedia("(pointer: coarse)")` 为假 → 丢弃（桌面浏览器伪装移动 UA）。

**（2）取舍**

不拦截「移动端 + 无 referrer + 首页」组合，避免误伤书签与手动输入网址的访客；这类残留靠每周审计处理。

**（3）每周巡检**

关注五类信号：iOS 非法分辨率、`800x600` / `1080x1920`、单会话 ≥20 页、同页 5 秒内重复、同一分钟 ≥3 个会话。命中后人工确认再删。
