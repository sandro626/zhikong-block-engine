// platform (patch 0008): 平台不出第三方文档链接。它唯一的使用处是设置弹窗每项帮助末尾的「了解更多」，
// 没有可指向的页面时整体不渲染——留一句点不动的「了解更多」会让学生去点。调用方照旧传 slug 与文案，这里一律忽略。
const DocumentationLink = () => null;

export default DocumentationLink;
