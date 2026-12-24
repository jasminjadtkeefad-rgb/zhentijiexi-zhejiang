# 本地字体

网页仅请求同源的 WOFF2 字体。Georgia、Times New Roman 和 Arial 由设备提供，仓库不分发这些字体。字体替换时保留对应的版权声明和 SIL Open Font License 1.1。

| 文件 | 来源与处理 | 许可 |
| --- | --- | --- |
| han-*.woff2 | Adobe [思源黑体简体中文可变版 2.005](https://github.com/adobe-fonts/source-han-sans/blob/a4f7cf94edfb9d7ffbdfc4841de276358bd7e0f2/Variable/TTF/Subset/SourceHanSansCN-VF.ttf)，按界面与题库用字分包。修改后的文件内部名称为 Exam Han SC | OFL-Han.txt |
| inter-latin-600-normal.woff2 | [Inter](https://github.com/rsms/inter)，取自 npm 的 @fontsource/inter 5.3.2，原样保留 Latin SemiBold | OFL-Inter.txt |
| ipa-*.woff2 | [Noto Sans Regular](https://github.com/notofonts/noto-fonts) 2.004，取自 Debian 的 fonts-noto-core，保留音标、重音及相关字符，内部名称为 Exam IPA | OFL-IPA.txt |

两个可变字重汉字界面包优先覆盖选题页和其余界面。其他包按试题、解析、翻译及词典中的字频划分。font-faces.css 按字符范围匹配，配合 font-display: swap。未收录的新字由设备字体补足。

## 源文件 SHA-256

- SourceHanSansCN-VF.ttf `25a01e41b5cc99893eb35a6cd2cc7611841dc19eb03cbaf7f0c1de8210f2ba0b`
- NotoSans-Regular.ttf `89c3c497f618fdaa0b2d1e98fef93582f28c71debd2c4a8cdf41f190ced2909d`

入口页的 entrance.woff2 从现有 han-00 分包中提取省名和公共标题所需的字形，沿用 OFL-Han.txt 授权。学习界面继续使用原有分包。
