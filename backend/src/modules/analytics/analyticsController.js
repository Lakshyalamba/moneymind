import * as analyticsService from './analyticsService.js';
import { handleRouteError } from '../../shared/errors/handler.js';

export const getAnalytics = async (req, res) => {
  try {
    const data = await analyticsService.fetchAnalyticsData(req.user.userId, req.query);
    res.json(data);
  } catch (error) {
    return handleRouteError(res, error, 'Analytics calculation');
  }
};

export const getFinancialHealth = async (req, res) => {
  try {
    const health = await analyticsService.fetchFinancialHealthScore(req.user.userId, req.query);
    res.json(health);
  } catch (error) {
    return handleRouteError(res, error, 'Financial Health Score');
  }
};

export const getAnomalies = async (req, res) => {
  try {
    const list = await analyticsService.fetchAnomalies(req.user.userId);
    res.json(list);
  } catch (error) {
    return handleRouteError(res, error, 'Anomalies fetch');
  }
};
