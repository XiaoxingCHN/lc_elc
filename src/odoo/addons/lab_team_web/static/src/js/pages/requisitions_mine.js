/* ==========================================================================
 * 项目用料 P0 · 我的用料单（/lab/my-requisitions）
 * --------------------------------------------------------------------------
 * 页面只声明行容器后缀与列表端点；渲染/分页/明细/取消在 project 域共享脚本
 * workflow_project.js（LCReq.createPage）。读走 LC.rpc，取消走 LC.submit。
 * 本页不调用供应商检索，不写库存。
 * ========================================================================== */
(function () {
  'use strict';

  if (!window.LC || !window.LCReq) return;

  LC.register('requisitions_mine', LCReq.createPage({
    rowsKey: 'mine',
    listEndpoint: 'requisitionsMine',
    emptyText: '还没有用料单。'
  }));
})();