FROM node:20

WORKDIR /app
COPY package*.json ./
RUN npm install

COPY . .

CMD ["sh", "-c", "node backend/db/run-migrations.js && node server.js"]
