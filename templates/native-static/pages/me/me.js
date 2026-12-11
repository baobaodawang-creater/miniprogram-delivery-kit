Page({
  data: {
    actions: [
      { title: '我的订单', desc: '待付款 / 待核销 / 已完成' },
      { title: '我的优惠券', desc: '静态券包展示' },
      { title: '收货地址', desc: '演示版不保存真实地址' }
    ]
  },

  showDemoToast() {
    wx.showToast({
      title: '静态演示版，未接真实登录',
      icon: 'none'
    });
  }
});
