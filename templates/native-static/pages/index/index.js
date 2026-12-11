Page({
  data: {
    entries: [
      { title: '青山故事', desc: '村史风物', target: 'toast' },
      { title: '讲解接待', desc: '团队预约', target: 'activity' },
      { title: '产业服务', desc: '共创合作', target: 'toast' },
      { title: '场地租赁', desc: '营地会务', target: 'activity' },
      { title: '青山小店', desc: '在地好物', target: 'shop' }
    ],
    activities: [
      { title: '春日茶山慢行', time: '周六 09:30', tag: '亲子' },
      { title: '稻田手作课堂', time: '周日 14:00', tag: '手作' },
      { title: '村口黄昏市集', time: '每日 17:00', tag: '市集' }
    ]
  },

  goEntry(event) {
    const target = event.currentTarget.dataset.target;
    if (target === 'shop') {
      wx.switchTab({ url: '/pages/shop/shop' });
      return;
    }
    if (target === 'activity') {
      wx.navigateTo({ url: '/pages/activity/activity' });
      return;
    }
    wx.showToast({
      title: '演示版，未接接口',
      icon: 'none'
    });
  },

  goActivity() {
    wx.navigateTo({ url: '/pages/activity/activity' });
  },

  contactDemo() {
    wx.showToast({
      title: '演示客服浮窗',
      icon: 'none'
    });
  }
});
