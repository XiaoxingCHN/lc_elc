/* ==========================================================================
 * 项目用料 P0 · 用料单处理（/lab/requisitions）
 * --------------------------------------------------------------------------
 * 库存管理员本公司队列。页面只声明行容器后缀与列表端点；渲染/分页/明细/取消
 * 在 project 域共享脚本 workflow_project.js（LCReq.createPage）。
 * 读走 LC.rpc，取消走 LC.submit；服务端仍按管理员权限校验。
 * 本页不调用供应商检索，不写库存。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC || !window.LCReq) return;

  LC.register('requisitions', LCReq.createPage({
    rowsKey: 'queue',
    listEndpoint: 'requisitionsList',
    emptyText: '没有符合条件的用料单。'
  }));
})();