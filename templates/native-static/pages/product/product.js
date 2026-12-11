Page({
  data: {
    product: {
      name: '青山春笋',
      price: 29,
      unit: '份',
      desc: '清甜脆嫩，适合做应季主推。'
    }
  },

  onLoad(options) {
    this.setData({
      product: {
        name: options.name ? decodeURIComponent(options.name) : '青山春笋',
        price: options.price || 29,
        unit: options.unit ? decodeURIComponent(options.unit) : '份',
        desc: options.desc ? decodeURIComponent(options.desc) : '清甜脆嫩，适合做应季主推。'
      }
    });
  },

  addCart() {
    wx.navigateTo({ url: '/pages/cart/cart' });
  },

  buyNow() {
    wx.showToast({
      title: '演示版，未接支付',
      icon: 'none'
    });
  }
});
