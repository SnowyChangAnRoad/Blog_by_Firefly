# 域名切换与 HTTPS 迁移任务清单

站点从 `http://124.223.166.233` 迁移到 `https://snowy.xz.cn`。本文是本次迁移的唯一任务清单，按阶段执行，完成后本文件可归档保留。

## 0. 已确认的前提

| 项 | 值 / 决定 |
| --- | --- |
| 主域名（canonical） | `https://snowy.xz.cn` |
| 副域名 | `https://www.snowy.xz.cn` → 301 到裸域 |
| 旧 IP 入口 | `http://124.223.166.233` → 301 到裸域 |
| DNS | `snowy.xz.cn`、`www.snowy.xz.cn` 均已 A 记录指向 `124.223.166.233`（本地 nslookup 已验证） |
| 证书 | certbot + Let's Encrypt，同一张证书覆盖裸域与 www |
| 评论后端 | Artalk 改由主站 443 反代到 `/comments/`，8080 公网端口下线 |
| 统计后端 | Umami 仍走 `/stats` 反代，`BASE_PATH=/stats` 不变 |
| 备案 | 页脚展示 ICP 备案号与公安备案号 |

**核心约束**：页面一旦是 HTTPS，所有 `http://` 绝对地址都会被浏览器当作混合内容拦截。仓库内三处硬编码必须同步改：

- `src/config/siteConfig.ts` → `site_url`
- `src/config/analyticsConfig.ts` → `scriptUrl`、`replaysScriptUrl`、`domains`
- `src/config/commentConfig.ts` → `artalk.server`

## 1. 仓库改动（本地完成，需随代码一起发布）

- [x] `siteConfig.site_url` → `https://snowy.xz.cn`
- [x] `analyticsConfig` 三个地址 → `https://snowy.xz.cn/stats/...`、`domains: "snowy.xz.cn"`
- [x] `commentConfig.artalk.server` → `https://snowy.xz.cn/comments`
- [x] `src/config/FooterConfig.html` 写入 ICP 与公安备案号
- [ ] 提交并推送到 `migrate/blog`

## 2. 服务器阶段 1：让 80 端口先认域名

编辑 `/etc/nginx/conf.d/blog_firefly.conf`，仅把 `server_name` 改成三个名字（其余不动）：

```nginx
server {
    listen 80;
    server_name snowy.xz.cn www.snowy.xz.cn 124.223.166.233;
    ...
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
curl -I http://snowy.xz.cn/          # 期望 200
curl -I http://www.snowy.xz.cn/      # 期望 200
```

先备份原配置：

```bash
sudo cp /etc/nginx/conf.d/blog_firefly.conf /etc/nginx/conf.d/blog_firefly.conf.bak-$(date +%F)
```

## 3. 服务器阶段 2：签发证书

```bash
sudo apt update
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d snowy.xz.cn -d www.snowy.xz.cn --redirect
```

- 首次运行会要求填邮箱、同意条款，选 `Y` 同意；
- `--redirect` 表示顺手把 80 改写成跳 443；
- 成功后证书在 `/etc/letsencrypt/live/snowy.xz.cn/`；
- 续期由 `certbot.timer` 自动完成（`systemctl list-timers | grep certbot` 可查），续期后 nginx 会自动 reload。

## 4. 服务器阶段 3：整理最终 Nginx 配置

certbot `--redirect` 会把两个域名写进同一个 server 块，并留一个带 `if ($host = ...)` 的 80 块，还会让 `124.223.166.233` 落到 `return 404`。需要手动整理成下面的目标形态：80 块只做 301（含 acme 校验路径），443 分成「www 跳裸域」与「主站」两个块，评论走 `/comments/` 反代。

最终 `/etc/nginx/conf.d/blog_firefly.conf` 全量内容（顶部保留原有的两个 map 与 `limit_req_zone`，即 26.12.11 的 Umami 上报接口加固）：

> 没有启用 HTTP/2：Ubuntu 22.04 自带 nginx 1.18，`http2 on;` 不认；需要 HTTP/2 时改用 `listen 443 ssl http2;`。本机无 IPv6 地址，所有 `listen` 均不带 `[::]`。

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

# ---------- 80：统一跳 HTTPS（保留 acme 校验路径） ----------
server {
    listen 80;
    server_name snowy.xz.cn www.snowy.xz.cn 124.223.166.233;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/letsencrypt;
    }

    location / {
        return 301 https://snowy.xz.cn$request_uri;
    }
}

# ---------- 443：www 跳裸域 ----------
server {
    listen 443 ssl;
    server_name www.snowy.xz.cn;

    ssl_certificate     /etc/letsencrypt/live/snowy.xz.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/snowy.xz.cn/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    return 301 https://snowy.xz.cn$request_uri;
}

# ---------- 443：主站 ----------
server {
    listen 443 ssl;
    server_name snowy.xz.cn;

    ssl_certificate     /etc/letsencrypt/live/snowy.xz.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/snowy.xz.cn/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    root /var/www/blog_firefly/dist;
    index index.html;
    charset utf-8;

    gzip on;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json application/xml image/svg+xml;

    # 带哈希的构建资源，长缓存
    location /_astro/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # 相册原图，缓存 30 天
    location /gallery/ {
        expires 30d;
        add_header Cache-Control "public";
    }

    # Umami（不要写成 /stats/，Next.js 会把 /stats/ 重定向到 /stats）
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

    # 上报接口加固（26.12.11）：UA 黑名单 + Origin/Referer 双空拦截 + 频率限制
    location = /stats/api/send {
        if ($umami_block_ua)         { return 403; }
        if ($umami_reject_no_origin) { return 403; }
        limit_req zone=umami_send burst=10 nodelay;

        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Artalk 评论后端（替代原 8080 端口）
    location /comments/ {
        proxy_pass http://127.0.0.1:23366/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 10m;
    }

    location / {
        try_files $uri $uri/ =404;
        # HTML 不缓存：Astro 每次构建会更换资源哈希
        add_header Cache-Control "no-cache, must-revalidate";
    }

    error_page 404 /404.html;
    location = /404.html {
        internal;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

> `proxy_pass http://127.0.0.1:23366/;` 结尾的斜杠不能少：前端请求 `https://snowy.xz.cn/comments/api/v2/...`，去掉 `/comments` 前缀后才是 Artalk 真实的 `/api/v2/...`。

## 5. 服务器阶段 4：Artalk 同步

1. 改 `/etc/artalk/artalk.yml`：

   ```yaml
   trusted_domains:
     - https://snowy.xz.cn
     - https://www.snowy.xz.cn
   ```

   `site_default: SnowyChangAnRoad` 保持不变（改了就看不到历史评论）。

2. 重启：

   ```bash
   sudo systemctl restart artalk
   ```

3. 验证后端可用：

   ```bash
   curl -I https://snowy.xz.cn/comments/api/v2/conf
   ```

4. 验证通过后再下线 8080：

   ```bash
   sudo mv /etc/nginx/conf.d/artalk.conf /etc/nginx/conf.d/artalk.conf.disabled
   sudo nginx -t && sudo systemctl reload nginx
   sudo ufw delete allow 8080/tcp
   ```

   云厂商安全组同步删除 8080 放行规则。

## 6. 服务器阶段 5：发布代码

```bash
cd /var/www/blog_firefly
git status                                    # 确认无本地改动冲突
git restore .                                 # 还原构建生成文件
git pull --ff-only
set -a; . ~/.umami-stats.env; set +a
pnpm build
```

## 7. 验收

```bash
curl -I http://snowy.xz.cn/            # 301 → https://snowy.xz.cn/
curl -I http://www.snowy.xz.cn/        # 301 → https://snowy.xz.cn/
curl -I http://124.223.166.233/        # 301 → https://snowy.xz.cn/
curl -I https://www.snowy.xz.cn/       # 301 → https://snowy.xz.cn/
curl -I https://snowy.xz.cn/           # 200
curl -I https://snowy.xz.cn/posts/     # 403：dist/posts/ 是目录但无 index.html，nginx 固有行为，保留不改
curl -I https://snowy.xz.cn/rss.xml    # 200
curl -I https://snowy.xz.cn/stats      # 200
curl -I https://snowy.xz.cn/comments/api/v2/conf   # 200
curl -s https://snowy.xz.cn/ | grep -o '<link rel="canonical"[^>]*>'   # 应为 https://snowy.xz.cn/
curl -s https://snowy.xz.cn/ | grep -o 'https://snowy.xz.cn/stats/script.js'
curl -s https://snowy.xz.cn/ | grep -o 'beian'    # 页脚备案号存在
```

浏览器逐项确认：

- [ ] 地址栏为锁标识，无「不安全」提示
- [ ] 控制台无 `Mixed Content` 报错
- [ ] 文章页评论区加载、可发评论、历史评论仍在
- [ ] 留言板评论区正常
- [ ] `/stats` 可登录，实时面板有数据
- [ ] 页脚显示 ICP 备案号与公安备案号，链接可点
- [ ] 侧边栏访问量数字正常
- [ ] RSS / Sitemap 内链接为 `https://snowy.xz.cn`

## 8. 回滚

1. `sudo cp /etc/nginx/conf.d/blog_firefly.conf.bak-<日期> /etc/nginx/conf.d/blog_firefly.conf`（或手动改回旧配置），`sudo nginx -t && sudo systemctl reload nginx`；
2. 恢复 8080：`sudo mv /etc/nginx/conf.d/artalk.conf.disabled /etc/nginx/conf.d/artalk.conf`，重新放行 8080；
3. 仓库回退配置提交后重新 `pnpm build`。

证书可保留，不影响 IP + HTTP 回退。

## 9. 已知注意点

- `/posts/`、`/gallery/` 这类「存在目录但没有 `index.html`」的地址会返回 nginx 默认 403（HTML 页面自带 `add_header` 未用 `always`，所以 403 不带 cache-control）。这是 `try_files $uri $uri/ =404` 命中目录后由 index 模块产生的固有行为，已确认保留，不额外改写为 404。
- 证书续期后 nginx 会自动 reload（certbot 安装的 installer 为 nginx），无需手工干预；如失败可 `sudo certbot renew --dry-run` 排查。
- 旧的 `http://124.223.166.233` 访问记录仍留在 Umami 历史库里，域名切换后按新 host 统计，无需迁移；`IGNORE_IP` 规则保持不变。
- 备案号文案为 `粤ICP备2026201425号`、`粤公网安备44060402003605号`，链接分别指 `https://beian.miit.gov.cn/` 与 `https://beian.mps.gov.cn/`。
- 若后续启用 HSTS，确认 HTTPS 全站稳定后再加 `add_header Strict-Transport-Security "max-age=31536000" always;`。
