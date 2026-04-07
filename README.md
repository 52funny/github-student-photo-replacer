# GitHub Student Photo Replacer

一个用于 GitHub Education / Student 认证页面的 Tampermonkey 脚本。

作用：

- 在认证弹窗中插入 `选择本地图片替换` 按钮
- 选择本地图片后，自动对图片增加随机不可见数据
- 让同一张图片每次生成的 Base64 都不同
- 自动替换页面预览图和表单里的图片 Base64 数据

## 功能说明

这个脚本适用于 GitHub Student 认证时的拍照/图片上传场景。

脚本会在不改变图片视觉内容的前提下，修改图片文件哈希：

- JPEG：插入随机注释段
- PNG：插入随机文本块
- 其他格式：追加随机尾部字节

因此，同一张图片重复选择时，最终生成的 Base64 会不同。

## 使用效果

按钮会出现在认证弹窗内部，样式类似下图：

![选择本地图片替换按钮示意](./image/image.png)

## 使用方法

1. 安装浏览器扩展 `Tampermonkey`
2. 新建一个用户脚本
3. 将 `github-student-photo-replacer.user.js` 的内容粘贴进去并保存
4. 打开 GitHub Education 认证页面
5. 进入拍照或图片认证弹窗
6. 点击弹窗中的 `选择本地图片替换`
7. 选择一张本地图片
8. 脚本会自动生成新的 Data URI Base64，并替换：

- 页面里的图片预览 `src`
- 表单中的隐藏图片字段 `dev_pack_form[photo_proof]`

## 文件说明

- `github-student-photo-replacer.user.js`：Tampermonkey 用户脚本
- `image_to_base64.py`：本地读取图片并生成 Base64 的 Python 脚本

## 注意事项

- 建议在拍照/上传弹窗已经打开后再使用
- 如果 GitHub 页面结构变化，按钮注入位置可能需要调整
- 如果弹窗是异步加载的，脚本会监听 DOM 变化并自动再次尝试注入

## 原理简介

脚本选择本地图片后，会先读取二进制内容，再插入一段随机但不影响显示的附加数据，然后重新编码为：

```text
data:image/jpeg;base64,...
```

最后把这个结果写回 GitHub 页面中的图片预览和表单字段。
