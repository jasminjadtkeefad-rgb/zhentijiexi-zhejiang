// The browser previews these intervals. The server sets the actual due time for signed-in learners.
export const ratings = { again: '不认识', fuzzy: '模糊', familiar: '熟悉' };
const day = 24 * 60;
const intervals = [5, 30, 12 * 60, day, 2 * day, 4 * day, 7 * day, 15 * day, 30 * day];

export function nextReview(item, rating, now = Date.now()) {
  if (!Object.hasOwn(ratings, rating)) throw new Error('请选择有效的熟悉程度。');
  let stage;
  if (rating === 'again') stage = 0;
  if (rating === 'fuzzy') stage = 1;
  if (rating === 'familiar') {
    // A new familiar word starts at one day. After a lapse, check it again in twelve hours.
    stage = item.reviewCount ? Math.max(2, item.reviewStage + 1) : 3;
    if (item.rating === 'familiar' && Date.parse(item.nextReviewAt) > now) stage = item.reviewStage;
    stage = Math.min(stage, intervals.length - 1);
  }
  return {
    rating, reviewStage: stage, reviewCount: (item.reviewCount || 0) + 1,
    nextReviewAt: new Date(now + intervals[stage] * 60000).toISOString()
  };
}

export function intervalLabel(stage) {
  const minutes = intervals[stage];
  if (minutes >= day) return minutes / day + ' 天';
  if (minutes >= 60) return minutes / 60 + ' 小时';
  return minutes + ' 分钟';
}

export function validReview(item) {
  const { rating, reviewCount, reviewStage, nextReviewAt } = item;
  if (!Number.isInteger(reviewCount) || reviewCount < 1 || reviewCount > 2147483647 ||
      !Number.isInteger(reviewStage) || reviewStage < 0 || reviewStage >= intervals.length ||
      typeof nextReviewAt !== 'string' || !Number.isFinite(Date.parse(nextReviewAt))) return false;
  if (rating === 'again') return reviewStage === 0;
  if (rating === 'fuzzy') return reviewStage === 1;
  return rating === 'familiar' && reviewStage >= 2;
}
