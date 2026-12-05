// 回归脚本编译时用：静态资源在 Node 里没有实现，只声明类型让 tsc 放行
declare module '*.png';
declare module '*.jpg';
declare module '*.jpeg';
declare module '*.webp';
declare module '*.svg';
declare module '*.gif';
