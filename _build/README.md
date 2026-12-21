# GitHub Pages 静态版构建

在 `gh-pages` 分支的 `_build` 目录使用 Node.js 22 和 npm 运行以下命令。

```sh
npm ci
npm run build
```

- 修改 `template.html`、`worker.js` 或站点根目录下的 `assets/<源提交短号>/` 源文件，再重新构建。页面和缓存脚本由构建工具生成。
- `version.json` 的 `commit` 标识应用源码基线，`release` 标识这次静态资源的内容版本。构建会更新根目录的 `index.html`、`sw.js`、`version.json` 和 `lexicon/`。将这些产物与修改后的源文件一起发布。
- 首页内含样式、脚本、六省目录与浙江最新年份第一篇阅读。原题文件和原始词典继续保留。构建会把词典分成约 18 KiB 以内的小文件，再逐条校验重组结果。查词失败时可回退到原词典。
- 浏览器预取浙江下一篇，节省流量模式、2G 网络、离线和页面不可见时跳过预取。HTTPS 下的 Service Worker 只缓存本项目的静态页面与公开资料，不缓存账号接口。发布新版本会淘汰旧的静态资源缓存，保留本机学习数据。
- 验证时以 `/zhentijiexi-zhejiang/` 为站点路径，分别用新浏览器上下文测试首次打开、切题、查词，再启用 Service Worker 复测已阅读内容、断网恢复和下一版本更新。测试时使用独立浏览器配置，保留学习者的本机数据。

此构建仅供 GitHub Pages 静态网站使用，无需数据库、凭证或服务器部署脚本。
