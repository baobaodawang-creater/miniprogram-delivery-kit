Page({
  data: {
    items: [
      { id: 1, name: '青山春笋', price: 29, count: 1 },
      { id: 2, name: '桂花米露', price: 19, count: 2 }
    ],
    total: 67
  },

  onLoad() {
    this.updateTotal();
  },

  changeCount(event) {
    const id = Number(event.currentTarget.dataset.id);
    const delta = Number(event.currentTarget.dataset.delta);
    const items = this.data.items.map((item) => {
      if (item.id !== id) return item;
      return {
        ...item,
        count: Math.max(1, item.count + delta)
      };
    });
    this.setData({ items }, () => this.updateTotal());
  },

  updateTotal() {
    const total = this.data.items.reduce((sum, item) => sum + item.price * item.count, 0);
    this.setData({ total });
  },

  checkout() {
    wx.showToast({
      title: '演示版，未接支付',
      icon: 'none'
    });
  }
});
