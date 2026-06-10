// Admin Authentication Logic
document.addEventListener('DOMContentLoaded', () => {
    const API_BASE = 'http://localhost:5000/api';
    const authForm = document.getElementById('authForm');
    const jwtInput = document.getElementById('jwt');
    const errorMessage = document.getElementById('errorMessage');
    const successMessage = document.getElementById('successMessage');
    const loading = document.getElementById('loading');
    const submitBtn = document.getElementById('submitBtn');
    const testTokenBtn = document.getElementById('testTokenBtn');
    const togglePassword = document.getElementById('togglePassword');

    // Toggle password visibility
    togglePassword.addEventListener('click', (e) => {
        e.preventDefault();
        const isPassword = jwtInput.type === 'password';
        jwtInput.type = isPassword ? 'text' : 'password';
        togglePassword.textContent = isPassword ? 'Hide' : 'Show';
    });

    // Check if already authenticated
    const token = localStorage.getItem('adminToken');
    if (token) {
        validateTokenAndRedirect(token);
    }

    // Get test token
    testTokenBtn.addEventListener('click', async () => {
        try {
            testTokenBtn.disabled = true;
            testTokenBtn.textContent = 'Generating...';
            errorMessage.classList.remove('show');
            successMessage.classList.remove('show');

            const response = await fetch(`${API_BASE}/admin/test-token`);
            const data = await response.json();

            if (data.success && data.token) {
                // Auto-fill the token
                jwtInput.value = data.token;
                jwtInput.type = 'text'; // Show the token
                togglePassword.textContent = 'Hide';
                
                // Show success message
                successMessage.classList.add('show');
                successMessage.textContent = '✓ Token generated! Click "Authenticate & Proceed" to continue.';
                console.log('Test token generated successfully');
            } else {
                showError('Failed to generate test token');
            }
        } catch (err) {
            console.error('Test token generation error:', err);
            showError('Failed to generate test token');
        } finally {
            testTokenBtn.disabled = false;
            testTokenBtn.textContent = 'Get Test Token';
        }
    });

    authForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const token = jwtInput.value.trim();
        if (!token) {
            showError('Token is required');
            return;
        }

        validateTokenAndRedirect(token);
    });

    async function validateTokenAndRedirect(token) {
        try {
            submitBtn.disabled = true;
            errorMessage.classList.remove('show');
            successMessage.classList.remove('show');
            loading.classList.add('show');

            console.log('Sending token to verify endpoint...');

            const response = await fetch(`${API_BASE}/admin/verify-token`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ token })
            });

            console.log('Response status:', response.status);
            const data = await response.json();
            console.log('Response data:', data);

            if (response.ok && data.success) {
                // Store token and user info
                localStorage.setItem('adminToken', token);
                localStorage.setItem('adminUser', JSON.stringify(data.user));
                
                console.log('Token verified successfully. Redirecting to dashboard...');
                // Redirect to dashboard
                setTimeout(() => {
                    window.location.href = '/frontend/admin-dashboard.html';
                }, 500);
            } else {
                const errorMsg = data.error || 'Invalid token';
                console.error('Verification failed:', errorMsg);
                showError(errorMsg);
                submitBtn.disabled = false;
            }
        } catch (err) {
            console.error('Authentication error:', err);
            showError(err.message || 'Authentication failed. Please try again.');
            submitBtn.disabled = false;
        } finally {
            loading.classList.remove('show');
        }
    }

    function showError(message) {
        errorMessage.textContent = message;
        errorMessage.classList.add('show');
        successMessage.classList.remove('show');
    }
});
