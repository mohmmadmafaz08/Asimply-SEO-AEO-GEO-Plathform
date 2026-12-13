-- One database and user per local test site (disposable, bound to the local Docker network only).
CREATE DATABASE IF NOT EXISTS wp_yoast;
CREATE DATABASE IF NOT EXISTS wp_rankmath;
CREATE USER IF NOT EXISTS 'wp_yoast'@'%' IDENTIFIED BY 'local-test-only';
CREATE USER IF NOT EXISTS 'wp_rankmath'@'%' IDENTIFIED BY 'local-test-only';
GRANT ALL PRIVILEGES ON wp_yoast.* TO 'wp_yoast'@'%';
GRANT ALL PRIVILEGES ON wp_rankmath.* TO 'wp_rankmath'@'%';
FLUSH PRIVILEGES;
