FROM node:20-alpine

WORKDIR /app

RUN npm install -g pm2

COPY package.json package-lock.json* ./

RUN npm install

COPY . .

RUN mkdir -p logs

CMD ["pm2-runtime", "start", "ecosystem.config.js"]