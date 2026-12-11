Page({
  data: {
    activeCategory: '全部',
    categories: ['全部', '山野鲜食', '手作茶饮', '村礼伴手'],
    products: [
      { id: 1, name: '青山春笋', category: '山野鲜食', price: 29, unit: '份', desc: '清甜脆嫩，适合做应季主推。' },
      { id: 2, name: '稻田土鸡蛋', category: '山野鲜食', price: 36, unit: '盒', desc: '村民合作社直供静态展示。' },
      { id: 3, name: '木香菌菇包', category: '山野鲜食', price: 48, unit: '包', desc: '山林风味组合装。' },
      { id: 4, name: '云雾绿茶', category: '手作茶饮', price: 88, unit: '罐', desc: '适合做文旅伴手礼。' },
      { id: 5, name: '桂花米露', category: '手作茶饮', price: 19, unit: '瓶', desc: '活动现场饮品占位。' },
      { id: 6, name: '手炒麦茶', category: '手作茶饮', price: 42, unit: '袋', desc: '温润木香，适合秋冬。' },
      { id: 7, name: '竹编杯垫', category: '村礼伴手', price: 26, unit: '套', desc: '非遗手作展示款。' },
      { id: 8, name: '青山明信片', category: '村礼伴手', price: 18, unit: '套', desc: '游客纪念小物。' },
      { id: 9, name: '田园礼盒', category: '村礼伴手', price: 128, unit: '盒', desc: '企业团建伴手礼。' }
    ],
    filteredProducts: [],
    cartCount: 2,
    cartTotal: 65
  },

  onLoad() {
    this.filterProducts('全部');
  },

  changeCategory(event) {
    this.filterProducts(event.currentTarget.dataset.category);
  },

  filterProducts(category) {
    const filteredProducts = category === '全部'
      ? this.data.products
      : this.data.products.filter((product) => product.category === category);
    this.setData({
      activeCategory: category,
      filteredProducts
    });
  },

  goProduct(event) {
    const product = event.currentTarget.dataset.item;
    const query = [
      `name=${encodeURIComponent(product.name)}`,
      `price=${product.price}`,
      `unit=${encodeURIComponent(product.unit)}`,
      `desc=${encodeURIComponent(product.desc)}`
    ].join('&');
    wx.navigateTo({ url: `/pages/product/product?${query}` });
  },

  goCart() {
    wx.navigateTo({ url: '/pages/cart/cart' });
  }
});
