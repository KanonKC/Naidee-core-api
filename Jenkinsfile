pipeline {
    tools {
        git "Default"
    }
    agent {
        label "stargaze-builder"
    }
    environment {
        ENV_FILE=credentials("naidee-core-service-prod")
    }
    stages {
        stage("Setup Environment") {
            steps {
                echo "⚙️ Creating environment file with credentials..."
                sh 'cp $ENV_FILE .env'
            }
        }
        stage("Ensure Network") {
            steps {
                echo "🌐 Making sure the shared docker network exists..."
                sh '''
                NETWORK=$(grep -E '^DOCKER_NETWORK=' .env | cut -d= -f2- | tr -d '"')
                NETWORK=${NETWORK:-naidee-network}
                docker network inspect "$NETWORK" >/dev/null 2>&1 || docker network create "$NETWORK"
                '''
            }
        }
        stage("Run Container") {
            steps {
                script {
                    echo "🐳 Starting Docker container ..."
                    sh "docker compose up -d --build || docker-compose up -d --build"
                }
            }
        }
        stage("Migrate Database") {
            steps {
                echo "🔼 Waiting for app container to be ready..."
                sh '''
                for i in $(seq 1 30); do
                    if docker compose ps app --format "{{.Status}}" 2>/dev/null | grep -q "Up" || docker-compose ps app 2>/dev/null | grep -q "Up"; then
                        echo "✅ App container is running"
                        break
                    fi
                    sleep 1
                done
                '''
                echo "🔼 Running Prisma migrations..."
                sh 'docker compose exec -T app npx prisma migrate deploy || docker-compose exec -T app npx prisma migrate deploy'
            }
        }
    }
    post {
        success {
            echo "🎉 Deployment successful!"
        }
        failure {
            echo "🚨 Deployment failed!"
        }
        always {
            echo "🧹 Cleaning up environment file..."
            sh 'rm -f .env'
        }
    }
}
