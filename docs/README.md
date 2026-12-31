# 文档索引

- [产品设计](../DESIGN.md)
- [中文使用说明](../README.zh.md) / [English README](../README.md)
- [插件详情页（中文）](DETAIL.zh.md) / [Detail document (English)](DETAIL.md)

## 偏好存储

`dsh-iceberg` 通过 Cordis 保存 `defaultSort`、`includeTests`、`includeDocs` 和 `includeLocks`。
[共享偏好包](../../../packages/dsh-client-preferences/README.zh.md)从旧键 `dsh.iceberg.preferences.v1` 迁移这四个字段。
`showFilesHeaderAction` 仍保存在该键下，写入时保留其他字段。
顶栏排序与分面开关只修改当前页签的视图。
