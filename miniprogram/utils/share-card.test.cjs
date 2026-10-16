const assert = require('node:assert/strict')
const { monthlyShareCard, weeklyShareCard } = require('../../.timer-test-build/share-card.js')

const weekly = weeklyShareCard({ outdoorTotalMinutes: 315.4, checkinDays: 4, longestStreak: 3 })
assert.equal(weekly.headline, '户外 315 分钟')
assert.match(weekly.detail, /有效打卡 4 天/)

const monthly = monthlyShareCard({ checkinDays: 10, earnedBadgeTitles: ['初见阳光', '稳定出发'] })
assert.equal(monthly.headline, '有效打卡 10 天')
assert.equal(monthly.badge, '已获得：稳定出发')

const serialized = JSON.stringify({ weekly, monthly })
for (const forbidden of ['profile_id', 'nickname', 'location', 'vision', '视力', '学校']) {
  assert.equal(serialized.includes(forbidden), false)
}

console.log('share card tests passed')
