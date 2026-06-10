/**
 * Artillery Processor
 * 
 * Custom functions to extend Artillery's capabilities:
 * - Token management
 * - Request modification
 * - Response processing
 */

module.exports = {
  /**
   * Setup function - runs before scenarios
   * Initialize variables, setup data
   */
  setup: setupFunction,

  /**
   * Cleanup function - runs after scenarios
   * Cleanup resources, generate reports
   */
  cleanup: cleanupFunction,

  /**
   * Before request hook
   * Modify request before sending
   */
  beforeRequest: beforeRequestFunction,

  /**
   * After response hook
   * Process response, extract data
   */
  afterResponse: afterResponseFunction,
};

/**
 * Setup - Initialize test
 */
function setupFunction(context, ee, next) {
  console.log('🚀 Load test setup started');
  
  // Initialize request counter
  context.vars.requestCount = 0;
  context.vars.successCount = 0;
  context.vars.errorCount = 0;
  context.vars.startTime = Date.now();

  // Create user pool for authentication
  context.vars.users = [];
  for (let i = 0; i < 100; i++) {
    context.vars.users.push({
      email: `testuser${i}@example.com`,
      password: 'password123',
    });
  }

  ee.on('responseReceived', function(latency, statusCode, requestType, name, index, req, res) {
    context.vars.requestCount++;
    if (statusCode >= 200 && statusCode < 400) {
      context.vars.successCount++;
    } else {
      context.vars.errorCount++;
    }
  });

  return next();
}

/**
 * Cleanup - Finalize test
 */
function cleanupFunction(context, ee, next) {
  const duration = (Date.now() - context.vars.startTime) / 1000;
  const successRate = (context.vars.successCount / context.vars.requestCount) * 100;
  const errorRate = (context.vars.errorCount / context.vars.requestCount) * 100;
  const throughput = (context.vars.requestCount / duration).toFixed(2);

  console.log('\n📊 LOAD TEST RESULTS\n');
  console.log(`Total Requests: ${context.vars.requestCount}`);
  console.log(`Successful: ${context.vars.successCount} (${successRate.toFixed(2)}%)`);
  console.log(`Errors: ${context.vars.errorCount} (${errorRate.toFixed(2)}%)`);
  console.log(`Duration: ${duration.toFixed(2)}s`);
  console.log(`Throughput: ${throughput} req/s`);

  return next();
}

/**
 * Before Request - Modify request before sending
 */
function beforeRequestFunction(requestParams, context, ee, next) {
  // Add request ID for tracking
  requestParams.headers = requestParams.headers || {};
  requestParams.headers['X-Request-ID'] = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  // Add correlation ID for distributed tracing
  requestParams.headers['X-Correlation-ID'] = context.vars.correlationId || 
    `corr-${Math.random().toString(36).substr(2, 9)}`;

  // Add authorization header if token exists
  if (context.vars.authToken) {
    requestParams.headers['Authorization'] = `Bearer ${context.vars.authToken}`;
  }

  // Add user agent
  requestParams.headers['User-Agent'] = `Artillery-LoadTest/1.0`;

  // Log request details for debugging (limited to reduce overhead)
  if (context.vars.requestCount % 100 === 0) {
    console.log(`📤 Request #${context.vars.requestCount}: ${requestParams.method || 'GET'} ${requestParams.url}`);
  }

  return next();
}

/**
 * After Response - Process response
 */
function afterResponseFunction(requestParams, response, context, ee, next) {
  // Extract and store token from login response
  if (response.statusCode === 200 && requestParams.url.includes('/api/login')) {
    try {
      const responseBody = JSON.parse(response.body);
      if (responseBody.token) {
        context.vars.authToken = responseBody.token;
        context.vars.tokens = context.vars.tokens || [];
        context.vars.tokens.push(responseBody.token);
      }
    } catch (err) {
      // Ignore parse errors
    }
  }

  // Log response for monitoring (limited frequency)
  if (context.vars.requestCount % 100 === 0) {
    console.log(`📥 Response: ${response.statusCode} | Success: ${context.vars.successCount} | Errors: ${context.vars.errorCount}`);
  }

  // Track custom metrics
  const latency = response.timings ? response.timings.firstByte : 0;
  context.vars.lastLatency = latency;

  return next();
}
